export const BRANCHES = ['audio', 'spectrum', 'robot'] as const;
export type Branch = (typeof BRANCHES)[number];
export type Output = Branch | 'phone';
export type Selection = Output | 'board' | 'sfu';

export type SignalDetails = { selection: Selection; anchor: HTMLButtonElement };
export type ExplanationTrigger = {
  expanded: boolean;
  onSelect: (anchor: HTMLButtonElement) => void;
};

/** The SFU branches one audio input to both the browser and the telephone. */
export const anchors = {
  board: 'board',
  wifi: 'source-wifi',
  sfuInput: 'sfu-input',
  sources: { audio: 'source-audio', spectrum: 'source-spectrum', robot: 'source-robot' },
  relay: { audio: 'sfu-audio', spectrum: 'sfu-spectrum', robot: 'sfu-robot' },
  receivers: {
    audio: 'leaf-audio',
    phone: 'leaf-phone',
    spectrum: 'leaf-spectrum',
    robot: 'leaf-robot',
  },
} as const;

export const branchStyles = {
  audio: { text: 'text-audio', variable: '[--branch:var(--color-audio)]', icon: 'sound' },
  phone: { text: 'text-phone', variable: '[--branch:var(--color-phone)]', icon: 'phone' },
  spectrum: { text: 'text-spectrum', variable: '[--branch:var(--color-spectrum)]', icon: 'wave' },
  robot: { text: 'text-robot', variable: '[--branch:var(--color-robot)]', icon: 'control' },
} as const;
