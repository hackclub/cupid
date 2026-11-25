# Writes public/*.html from one template (head, header and footer partials).
# Run after changing a page's main content here: python3 dev/pages.py
import pathlib
OUT = pathlib.Path(__file__).resolve().parent.parent / 'public'

HEAD = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<meta property="og:title" content="{ogtitle}">
<meta property="og:description" content="{desc}">
<meta name="cupid-editor-url" content="">
<meta name="cupid-player-origin" content="">
<meta name="color-scheme" content="light dark">
{robots}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<script src="/theme.js"></script>
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
{script}</head>
<body{bodyattrs}>
{header}
<main id="main">
{main}
</main>
{footer}
</body>
</html>
'''

DESC = 'Make a game in your browser, ship it, and get real things for the hours that you put in. Cupid is a Hack Club program for teenagers.'

def page(name, title, main, script=None, desc=DESC, popup=False, robots=False):
    html = HEAD.format(
        title=title, ogtitle=title.split(' · ')[0], desc=desc,
        robots='<meta name="robots" content="noindex">\n' if robots or popup else '',
        script=f'<script type="module" src="/{script}"></script>\n' if script else '',
        bodyattrs=' class="popup" data-no-account-link' if popup else '',
        header='' if popup else '<!--#header-->',
        footer='' if popup else '<!--#footer-->',
        main=main.strip('\n'),
    )
    (OUT / name).write_text(html)

HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.1 4.4 2.6.8-1.5 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>'

page('index.html', 'Cupid · Make a game, get real things for it', '''
<section class="home-hero" aria-labelledby="hero-title">
  <div class="wrap hero-grid">
    <div class="hero-text">
      <h1 id="hero-title">Make a game in your browser, and get real things for it.</h1>
      <p class="lead">Cupid puts a code editor, a sprite editor, a sound effect maker and a music sequencer in one tab. When you ship a game, a reviewer plays it, and each hour that they approve is worth <b data-rate>10</b>&nbsp;hearts. You spend the hearts in the shop.</p>
      <div class="hero-actions">
        <a class="c-btn big primary cta" data-editor-link href="/">Open the editor</a>
        <a class="text-link" id="hero-signin" href="/signin">or sign in with Hack Club</a>
      </div>
      <p class="fine hero-who">For teenagers from 13 to 18. Hack Club checks your age once, for all of its programs.</p>
    </div>

    <div class="stickers" aria-label="Three things that were made in Cupid">
      <button type="button" class="sticker sprite" id="sticker-sprite" aria-label="Play the walk cycle of the sprite">
        <span class="sticker-art"><span class="walker" aria-hidden="true"></span></span>
        <span class="sticker-name">hero.png</span>
        <span class="sticker-what">A sprite, 16 by 20 pixels, with 4 frames</span>
      </button>
      <button type="button" class="sticker sound" id="sticker-sound" aria-label="Play the jump sound">
        <span class="sticker-art"><canvas width="240" height="80" aria-hidden="true"></canvas></span>
        <span class="sticker-name">jump.sfx</span>
        <span class="sticker-what">A sound effect from the Jump preset</span>
      </button>
      <button type="button" class="sticker song" id="sticker-song" aria-label="Play the song">
        <span class="sticker-art"><canvas width="240" height="80" aria-hidden="true"></canvas></span>
        <span class="sticker-name">theme.song</span>
        <span class="sticker-what">A song with 4 channels, at 132 beats a minute</span>
      </button>
      <p class="sticker-note">Press one. All three come from Heart Catcher, the starter game.</p>
    </div>
  </div>
</section>

<section class="home-how" aria-labelledby="how">
  <div class="wrap how-grid">
    <div>
      <h2 id="how">How it works</h2>
      <p class="muted">You don't need to install anything, and you don't need to know how to code yet.</p>
    </div>
    <ol class="how-list">
      <li><span class="n" aria-hidden="true">1</span><div><h3>Make a game</h3><p>Start from an example or from an empty project. You write the game in Lua with LÖVE 12, and you draw and compose in the same tab.</p></div></li>
      <li><span class="n" aria-hidden="true">2</span><div><h3>Connect Hackatime</h3><p>Hackatime counts the time that you spend in the editor. Time in the art and music tools counts too.</p></div></li>
      <li><span class="n" aria-hidden="true">3</span><div><h3>Publish and post devlogs</h3><p>A devlog is a screenshot and a few lines about what changed. Devlogs help the reviewer understand your hours. <a href="/devlogs">Read some devlogs</a></p></div></li>
      <li><span class="n" aria-hidden="true">4</span><div><h3>Ship it</h3><p>A reviewer plays the version that you shipped. If they approve it, you get <b data-rate>10</b> hearts for each hour. You can ship the same game again after you add more. <a href="/shop">See the shop</a></p></div></li>
    </ol>
  </div>
</section>

<section class="home-games" aria-labelledby="fresh">
  <div class="wrap">
    <div class="section-title"><h2 id="fresh">Games that people made here</h2><a class="text-link" href="/games">See all the games</a></div>
    <div class="grid stagger" id="fresh-games"></div>
  </div>
</section>

<section class="home-faq" id="faq" aria-labelledby="faq-title">
  <div class="wrap faq-grid">
    <div><h2 id="faq-title">Questions</h2></div>
    <div class="faq">
      <details><summary>Who can join?</summary><div class="answer"><p>Teenagers from 13 to 18, anywhere in the world. You verify who you are once, through Hack Club, and the same check works for every Hack Club program.</p></div></details>
      <details><summary>Which time counts as hours?</summary><div class="answer"><p>The time that Hackatime tracks while you work on your game in the Cupid editor. That includes writing code, and it includes drawing sprites and making sounds unless you turn that off in the settings of the editor. Time when you are idle or playing your own game doesn't count.</p><p>If you also work in a desktop editor, track that time with Hackatime too, and add the name of that project on the page of your game.</p></div></details>
      <details><summary>Do I need to know how to code?</summary><div class="answer"><p>No. You can start from an example and change it until it's yours. The editor explains errors in plain words, and LÖVE is a friendly way to learn. Art and music are part of making a game, too.</p></div></details>
      <details><summary>What is a devlog?</summary><div class="answer"><p>A devlog is a short update on the page of your game: a screenshot and a few lines about what you did. Devlogs show your progress, and they help the reviewer understand the hours that you tracked. A good habit is one devlog for every couple of hours of work.</p></div></details>
      <details><summary>How does review work?</summary><div class="answer"><p>When you ship, a reviewer plays the version that you shipped, reads your devlogs and checks your hours. If the reviewer approves the ship, the hearts go into your account. If the game needs changes, you get feedback, and you can fix it and ship again. Later you can ship the same game again for the new hours.</p></div></details>
      <details><summary>What is in the shop?</summary><div class="answer"><p>Things that help you make more games, like hardware, art supplies and stickers. Have a look in the <a href="/shop">shop</a>. Orders go to the address that you gave Hack Club.</p></div></details>
      <details><summary>Why do I need to verify with Hack Club?</summary><div class="answer"><p>These programs are for teenagers, so Hack Club checks your age once. Hack Club keeps your details. This site gets your address from Hack Club only when there is something to send to you.</p></div></details>
    </div>
  </div>
</section>

<section class="home-start">
  <div class="wrap start-grid">
    <img class="start-heart" src="/home/heart.png" width="16" height="16" alt="">
    <div>
      <h2>Start with Heart Catcher</h2>
      <p>The starter game has one sprite, two sound effects and a song. Change any of them, press F5, and play the result.</p>
    </div>
    <a class="c-btn big primary cta" id="start-link" data-editor-link href="/">Open Heart Catcher</a>
  </div>
</section>
''', 'home.js')

page('games.html', 'Games · Cupid', '''
<div class="wrap page">
  <div class="section-title"><h1>Games</h1><a class="c-btn primary" data-editor-link href="/">Make one</a></div>
  <div class="toolbar">
    <form class="search" id="search" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input class="c-input" type="search" name="q" placeholder="Search games" aria-label="Search games">
    </form>
    <div class="tabs" role="group" aria-label="Sort">
      <button type="button" data-sort="new" aria-pressed="true">New</button>
      <button type="button" data-sort="popular" aria-pressed="false">Popular</button>
      <button type="button" data-sort="shipped" aria-pressed="false">Shipped</button>
    </div>
  </div>
  <div class="grid stagger" id="games" aria-live="polite"></div>
  <div class="row center mt-24"><button class="c-btn" id="more" type="button" hidden>Load more</button></div>
</div>
''', 'gallery.js')

page('play.html', 'Play · Cupid', '''
<div class="wrap page" id="play-page">
  <div class="game-head" id="game-head"><div class="card skeleton narrow"><div class="line wide"></div><div class="line"></div></div></div>
  <div class="play-layout mt-24">
    <div>
      <div class="stage" id="stage"></div>
      <div class="stage-bar" id="stage-bar"></div>
      <div class="panel" id="about" hidden></div>
      <section class="mt-32" aria-labelledby="log-title">
        <div class="section-title"><h2 id="log-title">Devlogs</h2></div>
        <div id="composer"></div>
        <div class="timeline" id="timeline"></div>
      </section>
    </div>
    <aside class="side" id="side"></aside>
  </div>
</div>
''', 'play.js')

page('source.html', 'Source · Cupid', '''
<div class="wrap page">
  <div class="section-title" id="source-head"><h1>Source</h1></div>
  <p class="lead" id="source-lead">These are the files of this game. Anyone can read them and learn from them.</p>
  <div class="source-layout mt-24">
    <div class="file-list" id="files" aria-label="Files"></div>
    <div id="viewer"><pre class="code" aria-live="polite">Pick a file.</pre></div>
  </div>
</div>
''', 'source.js', desc='The source of a game made with Cupid.')

page('profile.html', 'Profile · Cupid', '''
<div class="wrap page">
  <div class="row profile-head" id="profile-head"></div>
  <div class="stat-row mt-24 narrow" id="profile-stats"></div>
  <div class="section-title mt-40"><h2>Games</h2></div>
  <div class="grid stagger" id="games"></div>
</div>
''', 'profile.js')

page('devlogs.html', 'Devlogs · Cupid', '''
<div class="wrap page">
  <div class="section-title"><h1>Devlogs</h1><span class="c-label">What people are making, with the newest first</span></div>
  <div class="feed stagger" id="feed"></div>
  <div class="row mt-24"><button class="c-btn" id="more" type="button" hidden>Load more</button></div>
</div>
''', 'devlogs.js')

page('shop.html', 'Shop · Cupid', '''
<section class="band yellow slim">
  <div class="wrap row between bottom">
    <div>
      <span class="c-label inherit">Spend your hearts</span>
      <h1 class="mt-8">The shop</h1>
    </div>
    <div id="shop-me"></div>
  </div>
</section>
<div class="wrap page">
  <div id="shop-notice"></div>
  <div class="shop-grid stagger" id="items"></div>
</div>
''', 'shop.js')

page('account.html', 'Your account · Cupid', '''
<div class="wrap page">
  <div class="row between" id="account-head"><h1>Your account</h1></div>
  <div id="account-flash" class="mt-16"></div>
  <div class="account-grid mt-24" id="account"></div>
</div>
''', 'account.js', robots=True)

page('review.html', 'Review · Cupid', '''
<div class="wrap page">
  <div class="section-title"><h1>Review</h1><div class="row" id="review-counts"></div></div>
  <div id="review-notice"></div>
  <div class="review-layout mt-16">
    <div>
      <div class="c-label mb-8">Waiting, oldest first</div>
      <div class="queue" id="queue"></div>
      <div class="c-label mt-24 mb-8">Decided lately</div>
      <div class="queue" id="decided"></div>
    </div>
    <div id="detail"><div class="empty"><h3>Pick a ship</h3><p class="muted">When you open a ship from the queue, it is held for you for a while, so that nobody else reviews it at the same time.</p></div></div>
  </div>
</div>
''', 'review.js', robots=True)

page('admin.html', 'Admin · Cupid', '''
<div class="wrap page">
  <div class="section-title"><h1>Admin</h1></div>
  <div class="tabs wraps mb-24" role="tablist" id="admin-tabs">
    <button type="button" role="tab" data-tab="overview" aria-selected="true">Overview</button>
    <button type="button" role="tab" data-tab="users" aria-selected="false">People</button>
    <button type="button" role="tab" data-tab="shop" aria-selected="false">Shop</button>
    <button type="button" role="tab" data-tab="orders" aria-selected="false">Orders</button>
    <button type="button" role="tab" data-tab="reports" aria-selected="false">Reports</button>
    <button type="button" role="tab" data-tab="sync" aria-selected="false">YSWS sync</button>
    <button type="button" role="tab" data-tab="log" aria-selected="false">Log</button>
  </div>
  <div id="admin-body"></div>
</div>
''', 'admin.js', robots=True)

page('signin.html', 'Sign in · Cupid', f'''
<div class="wrap page center-page">
  <div class="auth-card c-in">
    <div class="auth-top"></div>
    <h1>Sign in</h1>
    <p class="lead">You sign in to Cupid with your Hack Club account. If you don't have one yet, you can make one when you sign in. Hack Club also checks that you are a teenager (13 to 18).</p>
    <div id="signin-error" class="notice bad mt-16" hidden></div>
    <a class="c-btn primary big cta" id="hc-signin" href="/auth/hackclub">Sign in with Hack Club</a>
    <p class="fine mt-16">This site keeps your username and your Hack Club ID. Hack Club keeps your name, email and address. We get them from Hack Club only when we need to send you something or to record a ship.</p>
  </div>
</div>
''', 'signin.js', robots=True)

page('signup.html', 'Pick a username · Cupid', '''
<div class="wrap page center-page">
  <div class="auth-card c-in">
    <div class="auth-top yellow"></div>
    <h1>Pick a username</h1>
    <p class="lead">This is how people see you here. Use a nickname, not your real name.</p>
    <form id="signup" class="mt-16" novalidate>
      <div class="field">
        <label for="username">Username</label>
        <input class="c-input wide" id="username" name="username" autocomplete="username" required maxlength="20" spellcheck="false" autocapitalize="none">
        <span class="hint" id="username-rules">3 to 20 characters long, using lower-case letters, numbers, - and _. It must start with a letter or number.</span>
        <span class="error" data-error-for="username"></span>
      </div>
      <div class="field">
        <label for="displayName">Display name <span class="subtle">(optional)</span></label>
        <input class="c-input wide" id="displayName" name="displayName" maxlength="40">
        <span class="error" data-error-for="displayName"></span>
      </div>
      <p class="error" data-error-for="form"></p>
      <button class="c-btn primary big cta" type="submit">Make my account</button>
    </form>
  </div>
</div>
''', 'signup.js', robots=True)

page('editor-auth.html', 'Sign in the editor · Cupid', '''
<div class="auth-card c-in" id="panel" aria-busy="true"><div class="auth-top"></div><p class="lead">Loading…</p></div>
''', 'editor-auth.js', popup=True)

page('hackatime-connected.html', 'Hackatime · Cupid', '''
<div class="auth-card c-in" id="panel" aria-busy="true"><div class="auth-top blue"></div><p class="lead">Loading…</p></div>
''', 'hackatime-connected.js', popup=True)

page('404.html', 'Not found · Cupid', '''
<div class="wrap notfound">
  <h1>404</h1>
  <p class="lead mt-16">There is nothing at this address. The page may have been deleted, or the link may have a typo.</p>
  <div class="row mt-24"><a class="c-btn primary" href="/">Home</a><a class="c-btn" href="/games">Games</a></div>
</div>
''', robots=True)
print('ok')
