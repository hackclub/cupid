// Every word on the first-run screen (components/EditorFirstRun.vue), which
// the editor shows instead of an empty editor when this browser has no
// projects. Change the wording here; nothing else needs to change.

export default {
  title: 'Make a game',
  intro: 'Write LÖVE games in Lua with built-in sprite, sound, and music tools. Projects are saved in this browser.',
  choicesLabel: 'Start with',
  nameLabel: 'Project name',
  // The choices, in the order shown. `name` is the name field's default
  // for that choice.
  choices: {
    guide: {
      tag: 'New to LÖVE',
      title: 'Follow the first guide',
      text: 'Starts a blank project and opens the Coin Chase walkthrough in a new tab.',
      name: 'Coin Chase',
    },
    blank: {
      tag: 'From scratch',
      title: 'Blank game',
      text: 'Minimal main.lua and conf.lua with a moving circle, ready to run and edit.',
      name: 'My Game',
    },
    example: {
      tag: 'Finished game',
      title: 'Coin Chase',
      text: 'The complete game from the guide, with sprites, sound, and music to play or change.',
      name: 'Coin Chase',
    },
  },
  openArchive: 'Open .love or .zip…',
  start: 'Start',
  guidesLink: 'Guides',
  docsLink: 'cupid.lua reference',
  dropHint: 'Drop a .love or .zip file anywhere to open it',
  // In the console, after the guide opens (or if the browser blocked the new tab).
  guideOpened: (url) => `The first guide is open in another tab: ${url}`,
  guideBlocked: (url) => `Open the first guide here: ${url}`,
  failed: (message) => `Could not make the game: ${message}`,
};
