"""Backup integrity and failure behavior without serial I/O."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import flash_backup as backup
import flash_device

SERIAL = "AA:BB:CC:DD:EE:FF"
IDENTITY = f"usb:12346:4097:{SERIAL}"
OTHER = "usb:12346:4097:11:22:33:44:55:66"
BY_ID = f"/dev/serial/by-id/usb-Espressif_USB_JTAG_serial_debug_unit_{SERIAL}-if00"


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.size = patch.object(backup, "FLASH_BYTES", 64)
        self.size.start()
        self.addCleanup(self.size.stop)
        self.identity = self.enterContext(patch.object(backup, "device_identity", return_value=IDENTITY))

    def run_tool(self, command, **kwargs):
        self.assertTrue(kwargs["check"])
        self.assertNotIn("write-flash", command)
        self.assertNotIn("erase-flash", command)
        if "read-flash" in command:
            Path(command[-1]).write_bytes(b"x" * 64)

    def test_verified_image_is_preserved_and_rechecked(self):
        image = backup.create_backup(self.root, "test-port", self.run_tool)
        self.assertEqual(backup.require_backup(self.root), image)
        self.assertEqual(image.stat().st_mode & 0o777, 0o600)
        record = self.root / backup.RECORD_NAME
        self.assertEqual(record.stat().st_mode & 0o777, 0o600)
        metadata = json.loads(record.read_text())
        self.assertTrue(metadata["verified_against_device_flash"])
        self.assertEqual(metadata["device_identity"], IDENTITY)
        self.assertEqual(backup.require_device_backup("another-port", self.root), IDENTITY)
        with self.assertRaisesRegex(ValueError, "already exists"):
            backup.create_backup(self.root, "another-port", lambda *a, **k: self.fail("Must not contact hardware"))
        image.write_bytes(b"y" * 64)
        with self.assertRaisesRegex(ValueError, "No valid saved backup"):
            backup.require_backup(self.root)
        with self.assertRaisesRegex(ValueError, "No valid saved backup"):
            backup.require_device_backup("test-port", self.root)

    def test_missing_usb_identity_stops_before_reset_but_offline_checks_still_work(self):
        self.identity.return_value = None
        with self.assertRaisesRegex(ValueError, "Cannot identify"):
            backup.create_backup(self.root, "test-port", lambda *a, **k: self.fail("Must not reset the board"))
        self.identity.return_value = IDENTITY
        image = backup.create_backup(self.root, "test-port", self.run_tool)
        self.identity.return_value = None
        with self.assertRaisesRegex(ValueError, "Cannot identify"):
            backup.require_device_backup("test-port", self.root)
        self.identity.reset_mock()
        self.assertEqual(backup.require_backup(self.root), image)
        self.identity.assert_not_called()

    def test_wrong_board_stops_all_flash_modes_before_partition_read_or_write(self):
        backup.create_backup(self.root, "test-port", self.run_tool)
        self.identity.return_value = OTHER
        self.enterContext(patch.dict(os.environ, ESP32_PORT="test-port", RADIO_BACKUP_DIR=str(self.root)))
        self.enterContext(patch.object(flash_device, "ROOT", self.root))
        self.enterContext(patch.object(flash_device, "build_dir", return_value=self.root))
        run = self.enterContext(patch.object(subprocess, "run"))
        for args in ([], ["--firmware-only"], ["--music-only"], ["--full"]):
            with self.subTest(args=args), patch("sys.argv", ["flash_device.py", *args]):
                with self.assertRaisesRegex(SystemExit, "Cannot match"):
                    flash_device.main()
        run.assert_not_called()

    def test_only_a_matching_legacy_by_id_path_can_replace_a_missing_identity(self):
        backup.create_backup(self.root, BY_ID, self.run_tool)
        record = self.root / backup.RECORD_NAME
        data = json.loads(record.read_text())
        data["device_identity"] = OTHER
        record.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "Cannot match"):
            backup.require_device_backup(BY_ID, self.root)
        del data["device_identity"]
        record.write_text(json.dumps(data))
        self.assertEqual(backup.require_device_backup("/dev/ttyACM0", self.root), IDENTITY)
        self.assertEqual(json.loads(record.read_text()), data)
        self.identity.return_value = OTHER
        with self.assertRaisesRegex(ValueError, "Cannot match"):
            backup.require_device_backup(BY_ID, self.root)
        data["port"] = "/dev/ttyACM0"
        record.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "Cannot match"):
            backup.require_device_backup("/dev/ttyACM0", self.root)

    def test_portless_record_requires_original_full_verification_for_one_matching_board(self):
        image = backup.create_backup(self.root, BY_ID, self.run_tool)
        record = self.root / backup.RECORD_NAME
        data = json.loads(record.read_text())
        del data["device_identity"], data["port"]
        record.write_text(json.dumps(data))
        log = self.root / "flash-backup-verify.log"
        verified = (
            "USB mode:           USB-Serial/JTAG\n"
            f"MAC:                {SERIAL.lower()}\n"
            "Verifying 0x40 (64) bytes at 0x00000000 in flash against "
            "'artifacts/hardware-validation/factory-flash-32mb.bin'...\n"
            "Verification successful (digest matched).\n"
        )
        self.assertEqual(backup.require_backup(self.root), image)
        for contents in (None, verified + f"MAC: {SERIAL}\n", verified.replace("USB-Serial/JTAG", "other"),
                         verified.replace("0x40 (64)", "0x20 (32)"), verified.replace("0x00000000", "0x00001000"),
                         verified.replace(backup.IMAGE_NAME, "another.bin"), verified.replace("successful", "failed")):
            if contents is not None:
                log.write_text(contents)
            with self.assertRaisesRegex(ValueError, "Cannot match"):
                backup.require_device_backup(BY_ID, self.root)
        log.write_text(verified)
        self.assertEqual(backup.require_device_backup(BY_ID, self.root), IDENTITY)
        self.assertEqual(json.loads(record.read_text()), data)
        self.identity.return_value = OTHER
        with self.assertRaisesRegex(ValueError, "Cannot match"):
            backup.require_device_backup(BY_ID, self.root)

    def test_failed_verification_publishes_no_backup(self):
        def failing(command, **kwargs):
            self.run_tool(command, **kwargs)
            if "verify-flash" in command:
                raise subprocess.CalledProcessError(1, command)
        with self.assertRaises(subprocess.CalledProcessError):
            backup.create_backup(self.root, "test-port", failing)
        self.assertFalse((self.root / backup.IMAGE_NAME).exists())
        self.assertFalse((self.root / backup.RECORD_NAME).exists())

    def test_partial_read_is_not_verified(self):
        def partial(command, **kwargs):
            self.assertIn("read-flash", command)
            Path(command[-1]).write_bytes(b"short")
        with self.assertRaisesRegex(ValueError, "incomplete"):
            backup.create_backup(self.root, "test-port", partial)
        self.assertFalse((self.root / backup.RECORD_NAME).exists())

    def test_missing_or_malformed_record_is_rejected(self):
        for contents in [None, "not json", "[]", '{"verified_against_device_flash": true}']:
            if contents is not None:
                (self.root / backup.RECORD_NAME).write_text(contents)
            with self.assertRaisesRegex(ValueError, "No valid saved backup"):
                backup.require_backup(self.root)


if __name__ == "__main__":
    unittest.main()
