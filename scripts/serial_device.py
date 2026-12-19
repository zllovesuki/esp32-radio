"""Select the native USB serial port; explicit ESP32_PORT takes precedence."""
from glob import glob
import os
from pathlib import Path


def native_usb_port(serial):
    return f"/dev/serial/by-id/usb-Espressif_USB_JTAG_serial_debug_unit_{serial}-if00"


def device_port():
    explicit = os.environ.get("ESP32_PORT")
    if explicit:
        return explicit
    ports = glob(native_usb_port("*"))
    if len(ports) != 1:
        raise RuntimeError("Expected one Espressif USB debug device; set ESP32_PORT explicitly otherwise")
    return ports[0]


def device_identity(port):
    """Use USB serial identity rather than the reusable ttyACM device number."""
    from serial.tools.list_ports import comports
    selected = Path(port).resolve()
    for device in comports():
        if Path(device.device).resolve() == selected and device.serial_number:
            return f"usb:{device.vid}:{device.pid}:{device.serial_number}"
    return None
