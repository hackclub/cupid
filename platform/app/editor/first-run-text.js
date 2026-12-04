// Every word on the first-run screen (components/EditorFirstRun.vue), which
// the editor shows instead of an empty editor when this browser has no
// projects. Change the wording here; nothing else needs to change.

export default {
  title: 'Make a game',
  intro: 'Write LÖVE games in Lua with built-in sprite, sound, and music tools. Projects are saved in this browser.',
  guideTitle: 'New to LÖVE?',
  guideText: 'Follow a step-by-step walkthrough to build your first game.',
  guideCta: 'Check out the guides!',
  blankLabel: 'Start from scratch',
  examplesLabel: 'Examples',
  nameLabel: 'Project name',
  defaultName: 'My Game',
  openArchive: 'Open .love or .zip…',
  start: 'Start',
  docsLink: 'cupid.lua reference',
  dropHint: 'Drop a .love or .zip file anywhere to open it',
  failed: (message) => `Could not make the game: ${message}`,
};
