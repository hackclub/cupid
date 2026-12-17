// The settings dialog: sections on the left, rows of label + control on
// the right, and a search box that filters rows across all sections. The
// dialog's body is a Vue component (components/SettingsDialog.vue); this
// module says which sections and rows there are, and opens it.

import { createApp } from 'vue';
import { openDialog } from './ui.js';
import SettingsDialog from './components/SettingsDialog.vue';

const switchControl = () => ({ type: 'switch' });
const selectControl = (options) => ({ type: 'select', options });
const segmentedControl = (options) => ({ type: 'segmented', options });
const stepperControl = ({ min, max, step = 1, unit = '' }) => ({ type: 'stepper', min, max, step, unit });

/**
 * sections: [{id, label, icon, rows: [{key?, label, desc?, descLink?, control, keywords?}]}
 *            | {id, label, icon, searchable: false, shortcuts}]
 * control: see components/SettingsRow.vue.
 */
function buildSections(shortcutGroups) {
  return [
    {
      id: 'appearance', label: 'Appearance', icon: 'sun', rows: [
        { key: 'theme', label: 'Theme', desc: 'System uses the same theme as your operating system.', control: segmentedControl([['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']]) },
        { key: 'contrast', label: 'Contrast', desc: 'High contrast adds a border around every control and uses pure black and white.', keywords: 'accessibility a11y borders', control: segmentedControl([['normal', 'Normal'], ['high', 'High', 'contrast']]) },
        { key: 'editorFontSize', label: 'Font size in the code editor', desc: `You can also press ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + and ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} − in the code editor.`, control: stepperControl({ min: 9, max: 28, unit: ' px' }) },
      ],
    },
    {
      id: 'editor', label: 'Editor', icon: 'code', rows: [
        { key: 'tabSize', label: 'Tab size', control: selectControl([[2, '2 spaces'], [3, '3 spaces'], [4, '4 spaces'], [8, '8 spaces']]) },
        { key: 'insertSpaces', label: 'Indent with spaces', desc: 'When this is off, the editor indents with tab characters.', control: switchControl() },
        { key: 'wordWrap', label: 'Word wrap', desc: 'Wrap long lines so that they fit the width of the editor (Alt+Z).', control: switchControl() },
        { key: 'lineNumbers', label: 'Line numbers', control: switchControl() },
        { key: 'highlightActiveLine', label: 'Highlight the current line', control: switchControl() },
        { key: 'syntaxCheck', label: 'Show syntax errors while you type', desc: 'Marks Lua code that can\'t run, such as a missing end, before you run the game.', keywords: 'lint error check', control: switchControl() },
        { key: 'showWhitespace', label: 'Show whitespace', desc: 'Show a dot for each space and an arrow for each tab.', control: switchControl() },
        { key: 'closeBrackets', label: 'Close brackets and quotes automatically', control: switchControl() },
        { key: 'autocomplete', label: 'Show suggestions while you type', desc: 'Suggests names from the LÖVE API, Lua keywords and names from your files. You can always press Ctrl+Space to show suggestions.', control: switchControl() },
        { key: 'hoverDocs', label: 'Show docs when you hover over a name', desc: 'Shows what a LÖVE, Lua or Cupid function does.', keywords: 'tooltip documentation', control: switchControl() },
        { key: 'signatureHelp', label: 'Show a function’s arguments while you type', desc: `You can always press ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}+Shift+Space to show them.`, keywords: 'tooltip signature documentation', control: selectControl([['full', 'Arguments and docs'], ['short', 'Arguments only'], ['off', 'Off']]) },
      ],
    },
    {
      id: 'files', label: 'Files', icon: 'file', rows: [
        { key: 'autoSave', label: 'Auto save', desc: 'Either way, your files are stored in this browser.', control: selectControl([['off', 'Off'], ['delay', 'After a short delay'], ['blur', 'When you leave the editor']]) },
        { key: 'trimWhitespaceOnSave', label: 'Trim trailing whitespace when saving', control: switchControl() },
        { key: 'finalNewlineOnSave', label: 'End files with a newline when saving', control: switchControl() },
      ],
    },
    {
      id: 'run', label: 'Running', icon: 'play', rows: [
        { key: 'autorun', label: 'Run after saving', desc: 'Restart the game every time you save a file.', control: switchControl() },
        { key: 'focusGameOnRun', label: 'Focus the game when it starts', desc: 'Your key presses go to the game instead of the editor.', control: switchControl() },
        { key: 'clearConsoleOnRun', label: 'Clear the console on each run', control: switchControl() },
        { key: 'compatCheck', label: 'Check web compatibility', desc: 'Before each run and each export, list any code that can\'t work in a browser.', control: switchControl() },
        { key: 'scaleMode', label: 'Game scaling', desc: 'How a game with a fixed window size fits in the game panel. Pixel-perfect only scales by whole numbers, so the pixels stay sharp.', control: selectControl([['fit', 'Fit'], ['integer', 'Pixel-perfect'], ['none', 'Actual size']]) },
        { key: 'jit', label: 'JIT compiler for Lua', desc: 'Compiles Lua code that runs often to WebAssembly, so that it runs faster. Turn it off to compare the speed, or to check whether the compiler causes a bug.', control: switchControl() },
      ],
    },
    {
      id: 'console', label: 'Console', icon: 'terminal', rows: [
        { key: 'consoleTimestamps', label: 'Show timestamps', control: switchControl() },
        { key: 'consoleWrap', label: 'Wrap long lines', control: switchControl() },
      ],
    },
    {
      id: 'hackatime', label: 'Hackatime', icon: 'clock', rows: [
        // The Hackatime row and its Connect flow: components/HackatimeSetting.vue.
        { label: 'Hackatime', descLink: { href: 'https://hackatime.hackclub.com', text: 'Hackatime' }, desc: ' counts your coding hours for Cupid. The site keeps the time you spend here, from before you sign in too, and sends all of it to Hackatime once you connect it.', keywords: 'wakatime time tracking hack club hours connect sign in', control: { type: 'hackatime' } },
      ],
    },
    { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', searchable: false, shortcuts: shortcutGroups },
  ];
}

/** shortcutGroups: [[title, [{label, keys: [[...combo]]}]]] */
export function openSettings({ section = 'appearance', shortcutGroups = [] } = {}) {
  // The component renders the nav and the content into the layout itself,
  // which openDialog puts in the dialog's body.
  const body = document.createElement('div');
  body.className = 'settings-layout';
  const app = createApp(SettingsDialog, { sections: buildSections(shortcutGroups), section });
  app.mount(body);
  return openDialog({
    title: 'Settings',
    body,
    className: 'settings-dialog',
    // Not on a touch screen: there, focus in a field brings up the keyboard.
    onOpen: () => { if (!matchMedia('(pointer: coarse)').matches) body.querySelector('.settings-search input')?.focus(); },
  }).finally(() => app.unmount());
}
