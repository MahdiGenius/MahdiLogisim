// Library / tool catalog for the Explorer tree.
// Names and ordering mirror classic Logisim 2.7.2 (resources/logisim/en/std.properties).

export interface LibraryTool {
  name: string;
  /** icon file in /public/icons */
  icon: string;
  /** short description (tooltip), same wording as Logisim's English bundle where available */
  tip?: string;
}

export interface LibraryDef {
  id: string;
  name: string;
  tools: LibraryTool[];
}

export const LIBRARIES: LibraryDef[] = [
  {
    id: 'wiring',
    name: 'Wiring',
    tools: [
      { name: 'Splitter', icon: 'splitter.gif', tip: 'Splitter' },
      { name: 'Pin', icon: 'pinInput.gif', tip: 'Pin' },
      { name: 'Probe', icon: 'probe.gif', tip: 'Probe' },
      { name: 'Tunnel', icon: 'tunnel.gif', tip: 'Tunnel' },
      { name: 'Pull Resistor', icon: 'pullrect.gif', tip: 'Pull Resistor' },
      { name: 'Clock', icon: 'clock.gif', tip: 'Clock' },
      { name: 'Constant', icon: 'constant.gif', tip: 'Constant' },
      { name: 'Power', icon: 'power.gif', tip: 'Power' },
      { name: 'Ground', icon: 'ground.gif', tip: 'Ground' },
      { name: 'Transistor', icon: 'trans0.gif', tip: 'Transistor' },
      { name: 'Transmission Gate', icon: 'transmis.gif', tip: 'Transmission Gate' },
      { name: 'Bit Extender', icon: 'extender.gif', tip: 'Bit Extender' },
    ],
  },
  {
    id: 'gates',
    name: 'Gates',
    tools: [
      { name: 'NOT Gate', icon: 'notGate.gif', tip: 'NOT Gate' },
      { name: 'Buffer', icon: 'bufferGate.gif', tip: 'Buffer' },
      { name: 'AND Gate', icon: 'andGate.gif', tip: 'AND Gate' },
      { name: 'OR Gate', icon: 'orGate.gif', tip: 'OR Gate' },
      { name: 'NAND Gate', icon: 'nandGate.gif', tip: 'NAND Gate' },
      { name: 'NOR Gate', icon: 'norGate.gif', tip: 'NOR Gate' },
      { name: 'XOR Gate', icon: 'xorGate.gif', tip: 'XOR Gate' },
      { name: 'XNOR Gate', icon: 'xnorGate.gif', tip: 'XNOR Gate' },
      { name: 'Odd Parity', icon: 'parityOddGate.gif', tip: 'Odd Parity' },
      { name: 'Even Parity', icon: 'parityEvenGate.gif', tip: 'Even Parity' },
      { name: 'Controlled Buffer', icon: 'controlledBuffer.gif', tip: 'Controlled Buffer' },
      { name: 'Controlled Inverter', icon: 'controlledInverter.gif', tip: 'Controlled Inverter' },
    ],
  },
  {
    id: 'plexers',
    name: 'Plexers',
    tools: [
      { name: 'Multiplexer', icon: 'multiplexer.gif', tip: 'Multiplexer' },
      { name: 'Demultiplexer', icon: 'demultiplexer.gif', tip: 'Demultiplexer' },
      { name: 'Decoder', icon: 'decoder.gif', tip: 'Decoder' },
      { name: 'Priority Encoder', icon: 'priencod.gif', tip: 'Priority Encoder' },
      { name: 'Bit Selector', icon: 'bitSelector.gif', tip: 'Bit Selector' },
    ],
  },
  {
    id: 'arith',
    name: 'Arithmetic',
    tools: [
      { name: 'Adder', icon: 'adder.gif', tip: 'Adder' },
      { name: 'Subtractor', icon: 'subtractor.gif', tip: 'Subtractor' },
      { name: 'Multiplier', icon: 'multiplier.gif', tip: 'Multiplier' },
      { name: 'Divider', icon: 'divider.gif', tip: 'Divider' },
      { name: 'Negator', icon: 'negator.gif', tip: 'Negator' },
      { name: 'Comparator', icon: 'comparator.gif', tip: 'Comparator' },
      { name: 'Shifter', icon: 'shifter.gif', tip: 'Shifter' },
      { name: 'Bit Adder', icon: 'bitadder.gif', tip: 'Bit Adder' },
      { name: 'Bit Finder', icon: 'bitfindr.gif', tip: 'Bit Finder' },
    ],
  },
  {
    id: 'memory',
    name: 'Memory',
    tools: [
      { name: 'D Flip-Flop', icon: 'dFlipFlop.gif', tip: 'D Flip-Flop' },
      { name: 'T Flip-Flop', icon: 'tFlipFlop.gif', tip: 'T Flip-Flop' },
      { name: 'J-K Flip-Flop', icon: 'jkFlipFlop.gif', tip: 'J-K Flip-Flop' },
      { name: 'S-R Flip-Flop', icon: 'srFlipFlop.gif', tip: 'S-R Flip-Flop' },
      { name: 'Register', icon: 'register.gif', tip: 'Register' },
      { name: 'Counter', icon: 'counter.gif', tip: 'Counter' },
      { name: 'Shift Register', icon: 'shiftreg.gif', tip: 'Shift Register' },
      { name: 'Random Generator', icon: 'random.gif', tip: 'Random Generator' },
      { name: 'RAM', icon: 'ram.gif', tip: 'RAM' },
      { name: 'ROM', icon: 'rom.gif', tip: 'ROM' },
    ],
  },
  {
    id: 'io',
    name: 'Input/Output',
    tools: [
      { name: 'Button', icon: 'button.gif', tip: 'Button' },
      { name: 'Joystick', icon: 'joystick.gif', tip: 'Joystick' },
      { name: 'Keyboard', icon: 'keyboard.gif', tip: 'Keyboard' },
      { name: 'LED', icon: 'led.gif', tip: 'LED' },
      { name: '7-Segment Display', icon: '7seg.gif', tip: '7-Segment Display' },
      { name: 'Hex Digit Display', icon: 'hexdig.gif', tip: 'Hex Digit Display' },
      { name: 'LED Matrix', icon: 'dotmat.gif', tip: 'LED Matrix' },
      { name: 'TTY', icon: 'tty.gif', tip: 'TTY' },
    ],
  },
  {
    id: 'base',
    name: 'Base',
    tools: [
      { name: 'Poke Tool', icon: 'poke.gif', tip: 'Poke Tool' },
      { name: 'Edit Tool', icon: 'select.gif', tip: 'Edit Tool' },
      { name: 'Select Tool', icon: 'select.gif', tip: 'Select Tool' },
      { name: 'Wiring Tool', icon: 'wiring.gif', tip: 'Wiring Tool' },
      { name: 'Text Tool', icon: 'menu.gif', tip: 'Text Tool' },
      { name: 'Menu Tool', icon: 'select.gif', tip: 'Menu Tool' },
      { name: 'Label', icon: 'text.gif', tip: 'Label' },
    ],
  },
];

export const subcircuitIcon = 'subcirc.gif';

export interface LibraryNodeItem {
  type: 'folder' | 'circuit' | 'library' | 'libtool';
  id: string;
  label: string;
  depth: number;
  icon?: string;
  tip?: string;
  /** whether an expand handle exists */
  expandable?: boolean;
  expanded?: boolean;
}
