<script setup lang="ts">
// The editor: the Cupid site's own page at /editor. The shell below is
// rendered with the page; the editor's code (app/editor/) takes it over in
// the browser, once it knows where the site's player is (/api/config). Its
// look comes from its own stylesheets, not the site's.
import '~/editor/editor.css';
import '~/editor/assets/assets.css';
import '~/editor/portal.css';

definePageMeta({ layout: false });
useHead({
  title: 'Editor',
  meta: [
    { name: 'description', content: 'Make LÖVE 12 games in your browser: code, sprites, sound effects and music. Ship them for the Cupid YSWS.' },
    { name: 'color-scheme', content: 'dark light' },
  ],
  // The saved theme, before the first paint (see app/editor/settings.js).
  script: [{ innerHTML: THEME, tagPosition: 'head' }],
});

// If the editor's code can't load, say so instead of spinning forever. The
// shell is never re-rendered by Vue: the editor's code changes it directly.
function bootFailed() {
  const el = document.getElementById('editor-loading');
  if (el && !(window as any).studio) el.textContent = 'Cupid could not load. Check your connection and reload the page.';
}

onMounted(async () => {
  const boot = setTimeout(bootFailed, 20000);
  try {
    const config = await api<any>('/api/config');
    const origin = config.playerOrigin || '';
    // Games run in the site's player, sandboxed away from the site (runner.js).
    (globalThis as any).CUPID_CONFIG = {
      platformUrl: location.origin,
      playerUrl: `${origin}/player/player.html`,
      playerSandbox: `allow-scripts allow-pointer-lock allow-downloads${origin ? ' allow-same-origin' : ''}`,
    };
    await import('~/editor/app.js');
    clearTimeout(boot);
  } catch (e) {
    console.error(e);
    bootFailed();
  }
});
</script>

<script lang="ts">
const THEME = `(function () {
    var t = 'system';
    var s = null;
    try {
      s = JSON.parse(localStorage.getItem('cupid.settings') || localStorage.getItem('smitten.settings') || '{}');
      if (s && s.theme) t = s.theme;
      else if (localStorage.getItem('lws.theme')) t = JSON.parse(localStorage.getItem('lws.theme'));
    } catch (e) {}
    if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    if (s && s.contrast === 'high') document.documentElement.dataset.contrast = 'high';
  })();`;
</script>

<template>
  <div id="app" class="booting">
    <header class="topbar">
      <button id="btn-sidebar" class="icon-btn" type="button" data-icon="sidebar" title="Toggle file panel (Ctrl+B)" aria-label="Toggle file panel" aria-pressed="true"></button>
      <a class="brand" href="/editor" title="Cupid">
        <!--logo:mark 2 class="brand-mark" aria-hidden="true"--><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="32" height="32" shape-rendering="crispEdges" class="brand-mark" aria-hidden="true"><path fill="#7a0c38" d="M3 1h10v1h-10zM2 2h1v1h-1zM13 2h1v1h-1zM1 3h1v1h-1zM14 3h1v1h-1zM1 4h1v1h-1zM14 4h1v1h-1zM1 5h1v1h-1zM14 5h1v1h-1zM1 6h1v1h-1zM14 6h1v1h-1zM1 7h1v1h-1zM14 7h1v1h-1zM1 8h1v1h-1zM14 8h1v1h-1zM1 9h1v1h-1zM14 9h1v1h-1zM1 10h1v1h-1zM14 10h1v1h-1zM1 11h1v1h-1zM14 11h1v1h-1zM1 12h1v1h-1zM14 12h1v1h-1zM2 13h1v1h-1zM13 13h1v1h-1zM3 14h10v1h-10z"/><path fill="#ffcde1" d="M3 2h10v1h-10zM2 3h1v1h-1zM13 3h1v1h-1z"/><path fill="#ff8fbd" d="M3 3h10v1h-10zM2 4h12v1h-12zM2 5h3v1h-3zM7 5h2v1h-2zM11 5h3v1h-3zM3 6h1v1h-1zM12 6h1v1h-1zM2 7h1v1h-1zM13 7h1v1h-1zM3 8h1v1h-1zM12 8h1v1h-1zM2 9h1v1h-1zM4 9h1v1h-1zM11 9h1v1h-1zM13 9h1v1h-1z"/><path fill="#ffffff" d="M5 5h2v1h-2zM9 5h2v1h-2zM4 6h8v1h-8zM4 7h8v1h-8zM4 8h8v1h-8zM5 9h6v1h-6zM6 10h4v1h-4zM7 11h2v1h-2z"/><path fill="#b5124f" d="M2 6h1v1h-1zM13 6h1v1h-1zM3 7h1v1h-1zM12 7h1v1h-1zM2 8h1v1h-1zM13 8h1v1h-1zM3 9h1v1h-1zM12 9h1v1h-1zM2 10h4v1h-4zM10 10h4v1h-4zM2 11h5v1h-5zM9 11h5v1h-5zM2 12h12v1h-12zM3 13h10v1h-10z"/><path fill="#160a2e" d="M1 13h1v1h-1zM14 13h1v1h-1zM2 14h1v1h-1zM13 14h1v1h-1zM3 15h10v1h-10z"/></svg><!--/logo:mark-->
        <!--logo:word 2 class="brand-name" role="img" aria-label="Cupid"--><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 49 16" width="98" height="32" shape-rendering="crispEdges" class="brand-name" role="img" aria-label="Cupid"><path fill="#160a2e" d="M0 10h1v1h-1zM10 10h2v1h-2zM32 10h1v1h-1zM38 10h1v1h-1zM1 11h1v1h-1zM9 11h1v1h-1zM12 11h1v1h-1zM31 11h1v1h-1zM39 11h1v1h-1zM2 12h7v1h-7zM13 12h9v1h-9zM27 12h4v1h-4zM33 12h5v1h-5zM40 12h9v1h-9zM22 15h5v1h-5z"/><path fill="#b5124f" d="M2 0h7v1h-7zM33 0h5v1h-5zM44 0h5v1h-5zM1 1h2v1h-2zM8 1h2v1h-2zM33 1h1v1h-1zM37 1h1v1h-1zM44 1h1v1h-1zM48 1h1v1h-1zM0 2h2v1h-2zM9 2h2v1h-2zM33 2h1v1h-1zM37 2h1v1h-1zM44 2h1v1h-1zM48 2h1v1h-1zM0 3h1v1h-1zM4 3h3v1h-3zM10 3h6v1h-6zM17 3h14v1h-14zM33 3h5v1h-5zM40 3h5v1h-5zM48 3h1v1h-1zM0 4h1v1h-1zM4 4h8v1h-8zM15 4h1v1h-1zM17 4h1v1h-1zM21 4h2v1h-2zM30 4h2v1h-2zM33 4h1v1h-1zM37 4h1v1h-1zM39 4h2v1h-2zM48 4h1v1h-1zM0 5h1v1h-1zM4 5h8v1h-8zM15 5h1v1h-1zM17 5h1v1h-1zM21 5h2v1h-2zM31 5h3v1h-3zM37 5h3v1h-3zM48 5h1v1h-1zM0 6h1v1h-1zM4 6h8v1h-8zM15 6h1v1h-1zM17 6h1v1h-1zM21 6h2v1h-2zM26 6h3v1h-3zM32 6h2v1h-2zM37 6h2v1h-2zM42 6h3v1h-3zM48 6h1v1h-1zM0 7h1v1h-1zM4 7h8v1h-8zM15 7h1v1h-1zM17 7h1v1h-1zM21 7h2v1h-2zM26 7h3v1h-3zM32 7h2v1h-2zM37 7h2v1h-2zM42 7h3v1h-3zM48 7h1v1h-1zM0 8h1v1h-1zM4 8h3v1h-3zM10 8h2v1h-2zM15 8h3v1h-3zM21 8h2v1h-2zM26 8h3v1h-3zM32 8h2v1h-2zM37 8h2v1h-2zM42 8h3v1h-3zM48 8h1v1h-1zM0 9h2v1h-2zM9 9h4v1h-4zM21 9h2v1h-2zM31 9h3v1h-3zM37 9h3v1h-3zM48 9h1v1h-1zM1 10h2v1h-2zM8 10h2v1h-2zM12 10h2v1h-2zM21 10h2v1h-2zM30 10h2v1h-2zM33 10h1v1h-1zM37 10h1v1h-1zM39 10h2v1h-2zM48 10h1v1h-1zM2 11h7v1h-7zM13 11h10v1h-10zM26 11h5v1h-5zM33 11h5v1h-5zM40 11h9v1h-9zM22 12h1v1h-1zM26 12h1v1h-1zM22 13h1v1h-1zM26 13h1v1h-1zM22 14h5v1h-5z"/><path fill="#ffffff" d="M3 1h5v1h-5zM34 1h3v1h-3zM45 1h3v1h-3zM2 2h7v1h-7zM34 2h3v1h-3zM45 2h3v1h-3zM1 3h3v1h-3zM7 3h3v1h-3zM45 3h3v1h-3zM1 4h3v1h-3zM12 4h3v1h-3zM18 4h3v1h-3zM23 4h7v1h-7zM34 4h3v1h-3zM41 4h7v1h-7zM1 5h3v1h-3zM12 5h3v1h-3zM18 5h3v1h-3zM23 5h8v1h-8zM34 5h3v1h-3zM40 5h8v1h-8z"/><path fill="#ffcde1" d="M1 6h3v1h-3zM12 6h3v1h-3zM18 6h3v1h-3zM23 6h3v1h-3zM29 6h3v1h-3zM34 6h3v1h-3zM39 6h3v1h-3zM45 6h3v1h-3zM1 7h3v1h-3zM12 7h3v1h-3zM18 7h3v1h-3zM23 7h3v1h-3zM29 7h3v1h-3zM34 7h3v1h-3zM39 7h3v1h-3zM45 7h3v1h-3zM1 8h3v1h-3zM7 8h3v1h-3zM12 8h3v1h-3zM18 8h3v1h-3zM23 8h3v1h-3zM29 8h3v1h-3zM34 8h3v1h-3zM39 8h3v1h-3zM45 8h3v1h-3zM2 9h7v1h-7zM13 9h8v1h-8zM23 9h8v1h-8zM34 9h3v1h-3zM40 9h8v1h-8zM3 10h5v1h-5zM14 10h7v1h-7zM23 10h7v1h-7zM34 10h3v1h-3zM41 10h7v1h-7zM23 11h3v1h-3zM23 12h3v1h-3zM23 13h3v1h-3z"/></svg><!--/logo:word-->
      </a>
      <span class="topbar-sep" aria-hidden="true"></span>
      <button id="btn-project" class="project-btn" type="button" aria-haspopup="dialog" title="Projects (Ctrl+O)">
        <span id="project-name" class="project-name">Loading…</span>
        <span class="chev" data-icon="chevronDown" data-icon-size="14"></span>
      </button>
      <span class="topbar-sep" aria-hidden="true"></span>

      <div class="toolbar run-controls" role="toolbar" aria-label="Run controls">
        <button id="btn-run" class="btn primary run-btn cta" type="button" data-icon="play" data-icon-size="14" title="Save and run (F5)"><span class="label">Run</span></button>
        <button id="btn-stop" class="icon-btn" type="button" data-icon="stop" title="Stop (Shift+F5)" aria-label="Stop" disabled></button>
        <button id="btn-restart" class="icon-btn" type="button" data-icon="restart" title="Restart (F5)" aria-label="Restart" disabled></button>
        <button id="btn-pause" class="icon-btn" type="button" data-icon="pause" title="Pause (F8)" aria-label="Pause" aria-pressed="false" disabled></button>
      </div>

      <div class="spacer"></div>

      <div class="toolbar" role="toolbar" aria-label="Project actions">
        <button id="btn-share" class="btn ghost" type="button" data-icon="link" title="Copy a link that contains this project"><span class="label">Share</span></button>
        <button id="btn-export" class="btn ghost" type="button" data-icon="download" aria-haspopup="menu" title="Export or download the project"><span class="label">Export</span></button>
        <span class="topbar-sep" aria-hidden="true"></span>
        <button id="btn-publish" class="btn cta" type="button" data-icon="rocket" data-icon-size="14" title="Publish this game to the Cupid site, to share it and ship it"><span class="label">Publish</span></button>
        <div id="account-area" class="account-area"></div>
        <span class="topbar-sep" aria-hidden="true"></span>
        <button id="btn-help" class="icon-btn" type="button" data-icon="help" aria-haspopup="menu" title="Help" aria-label="Help"></button>
        <button id="btn-settings" class="icon-btn" type="button" data-icon="settings" title="Settings (Ctrl+,)" aria-label="Settings"></button>
      </div>
    </header>

    <main id="workspace">
      <aside id="sidebar" aria-label="Project files">
        <div class="panel-header">
          <span class="panel-title">Files</span>
          <div class="panel-actions">
            <button id="btn-new-file" class="icon-btn small" type="button" data-icon="filePlus" title="New file (Alt+N)" aria-label="New file"></button>
            <button id="btn-new-folder" class="icon-btn small" type="button" data-icon="folderPlus" title="New folder" aria-label="New folder"></button>
            <button id="btn-import" class="icon-btn small" type="button" data-icon="upload" title="Import files, folders or a .love/.zip" aria-label="Import" aria-haspopup="menu"></button>
          </div>
        </div>
        <div id="asset-new" class="asset-new-row" aria-label="New asset"></div>
        <div id="file-tree" role="tree" aria-label="Files"></div>
        <div class="sidebar-footer" id="sidebar-footer"></div>
        <input type="file" id="input-files" multiple hidden>
        <input type="file" id="input-folder" webkitdirectory multiple hidden>
        <input type="file" id="input-archive" accept=".love,.zip,application/zip" hidden>
        <input type="file" id="input-open-project" accept=".love,.zip,application/zip" hidden>
      </aside>

      <div class="splitter v" data-split="sidebar" role="separator" aria-orientation="vertical" aria-label="Resize file panel" tabindex="0"></div>

      <section id="editor-pane" aria-label="Editor">
        <div id="tabs" role="tablist" aria-label="Open files"></div>
        <div id="editor-area">
          <div id="editor-host"></div>
          <div id="preview" hidden></div>
          <div id="tool-host" hidden></div>
          <div id="editor-empty" class="empty-state" hidden>
            <span class="empty-icon" data-icon="code" data-icon-size="32"></span>
            <h2>No file open</h2>
            <p>Pick a file in the sidebar, or find one by name.</p>
            <ul class="shortcut-list">
              <li><span>Go to file</span><span><kbd class="mod">Ctrl</kbd><kbd>P</kbd></span></li>
              <li><span>Command palette</span><span><kbd class="mod">Ctrl</kbd><kbd>Shift</kbd><kbd>P</kbd></span></li>
              <li><span>Run the game</span><span><kbd>F5</kbd></span></li>
              <li><span>Settings</span><span><kbd class="mod">Ctrl</kbd><kbd>,</kbd></span></li>
            </ul>
          </div>
          <div id="editor-loading" class="loading-state"><span class="spinner" aria-hidden="true"></span>Loading editor…</div>
        </div>
        <div id="statusbar">
          <button id="status-problems" class="status-item" type="button" title="Web compatibility issues found by the last check" hidden></button>
          <span id="status-left"></span>
          <span class="spacer"></span>
          <button id="status-cursor" class="status-item" type="button" title="Go to line (Ctrl+G)"></button>
          <button id="status-indent" class="status-item" type="button" title="Indentation (change in Settings)"></button>
          <button id="status-hackatime" class="status-item hackatime" type="button" title="Hackatime"></button>
          <span id="status-lang" class="status-item static"></span>
          <span id="status-engine" class="status-item static" title="Engine version"></span>
        </div>
      </section>

      <div class="splitter v" data-split="right" role="separator" aria-orientation="vertical" aria-label="Resize game panel" tabindex="0"></div>

      <section id="right-pane" aria-label="Game and console">
        <div id="game-panel">
          <div class="panel-header">
            <span id="game-title" class="panel-title">Game</span>
            <span id="game-state-label" class="panel-subtitle"></span>
            <div class="panel-actions">
              <button id="btn-forget-saves" class="icon-btn small" type="button" data-icon="trash" title="Forget this project's saves (cupid.save)" aria-label="Forget this project's saves"></button>
              <button id="btn-game-fullscreen" class="icon-btn small" type="button" data-icon="maximize" title="Fullscreen game" aria-label="Fullscreen game"></button>
              <button id="btn-popout" class="icon-btn small" type="button" data-icon="popout" title="Open the game in a new window" aria-label="Open game in a new window"></button>
            </div>
          </div>
          <div id="game-stage">
            <div id="game-empty" class="empty-state compact">
              <button id="btn-run-big" class="play-big" type="button" title="Run (F5)" aria-label="Run the game" data-icon="play" data-icon-size="20"></button>
              <p id="game-empty-text">Press <kbd>F5</kbd> to run your game</p>
            </div>
            <div id="game-loading" class="loading-state" hidden><span class="spinner" aria-hidden="true"></span>Starting LÖVE…</div>
            <div id="game-paused" class="paused-badge" hidden>
              <span data-icon="pause" data-icon-size="20"></span>Paused
            </div>
          </div>
        </div>
        <div class="splitter h" data-split="game" role="separator" aria-orientation="horizontal" aria-label="Resize console" tabindex="0"></div>
        <div id="console-panel">
          <div class="panel-header">
            <span class="panel-title">Console</span>
            <span id="console-badge" class="badge danger" hidden></span>
            <div class="panel-actions">
              <input id="console-filter" class="input small" type="search" placeholder="Filter" aria-label="Filter console output" spellcheck="false">
              <select id="console-level" class="select small" aria-label="Show">
                <option value="all">All</option>
                <option value="out">Output</option>
                <option value="err">Errors</option>
              </select>
              <button id="console-autoscroll" class="icon-btn small toggle" type="button" data-icon="scrollDown" title="Auto-scroll" aria-label="Auto-scroll" aria-pressed="true"></button>
              <button id="console-copy" class="icon-btn small" type="button" data-icon="copy" title="Copy console output" aria-label="Copy console output"></button>
              <button id="console-clear" class="icon-btn small" type="button" data-icon="clear" title="Clear console" aria-label="Clear console"></button>
            </div>
          </div>
          <div id="console-output" role="log" aria-live="polite" tabindex="0"></div>
        </div>
      </section>
    </main>
  </div>

  <div id="drop-overlay" hidden>
    <div class="drop-card">
      <span data-icon="upload" data-icon-size="28"></span>
      <strong>Drop to import</strong>
      <span>Files, folders, or a .love / .zip</span>
    </div>
  </div>
  <div id="toasts" aria-live="polite"></div>
</template>
