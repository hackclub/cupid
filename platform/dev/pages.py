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

DESC = 'Make a game in your browser, ship it, get stuff. Cupid is a Hack Club YSWS for teenagers.'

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

page('index.html', 'Cupid · Make a game. Get stuff.', '''
<section class="band pink hero">
  <div class="hero-hearts" id="hero-hearts" aria-hidden="true"></div>
  <div class="wrap">
    <span class="c-chip kicker" white>A Hack Club YSWS · for teens, 13 to 18</span>
    <h1>Make a <span class="hl">game</span>. Get stuff.</h1>
    <p class="lead">Cupid is a game studio in one browser tab. Write the code, draw the sprites, make the sound effects and the music. Ship what you make, earn hearts for every hour, and spend them in the shop.</p>
    <div class="hero-actions">
      <a class="c-btn big" data-editor-link href="/">Open the editor</a>
      <a class="c-btn big alt" id="hero-signin" href="/signin">Sign in with Hack Club</a>
    </div>
    <ol class="deal" aria-label="The deal">
      <li>Make a game in your browser</li>
      <li>Hackatime logs your hours</li>
      <li>Ship it for review</li>
      <li>Get hearts ♥ for every hour</li>
      <li>Spend them in the shop</li>
    </ol>
  </div>
</section>

<section class="band" aria-labelledby="how">
  <div class="wrap">
    <div class="section-title"><h2 id="how">How it works</h2><span class="c-label">Three steps, no installs</span></div>
    <div class="steps">
      <div class="step yellow">
        <span class="num">01</span>
        <h3>Make</h3>
        <p>Open the editor. Start from an example or a blank page. Code in Lua with <b>LÖVE 12</b>, paint pixel art, make sound effects and chiptune music, all built in.</p>
        <a data-editor-link href="/">Open the editor →</a>
      </div>
      <div class="step blue">
        <span class="num">02</span>
        <h3>Log</h3>
        <p>Connect <b>Hackatime</b> once and your hours count by themselves while you work. Post devlogs as you go: a screenshot and a few lines about what changed.</p>
        <a href="/devlogs">See devlogs →</a>
      </div>
      <div class="step green">
        <span class="num">03</span>
        <h3>Ship</h3>
        <p>Publish your game, then ship it from its page. A reviewer plays it. Approved hours turn into hearts: <b data-rate>10</b> ♥ for every hour. Ship again whenever you’ve added more.</p>
        <a href="/shop">See the shop →</a>
      </div>
    </div>
  </div>
</section>

<section class="band violet" aria-labelledby="who">
  <div class="wrap">
    <div class="section-title"><h2 id="who">Who can join</h2></div>
    <div class="facts">
      <div class="fact on-color"><strong>13–18</strong>Teenagers anywhere in the world. You verify who you are once, with Hack Club.</div>
      <div class="fact on-color"><strong><span data-min>1</span> h</strong>The least a ship can be. Most good ships are many hours: take your time.</div>
      <div class="fact on-color"><strong>0 lines</strong>of code needed to start. Never made a game? The examples and the art and music tools get you going.</div>
    </div>
  </div>
</section>

<section class="band" aria-labelledby="fresh">
  <div class="wrap">
    <div class="section-title"><h2 id="fresh">Fresh games</h2><a class="c-btn small" href="/games">All games →</a></div>
    <div class="grid stagger" id="fresh-games"></div>
  </div>
</section>

<section class="band surface" id="faq" aria-labelledby="faq-title">
  <div class="wrap">
    <div class="section-title"><h2 id="faq-title">Questions</h2></div>
    <div class="faq">
      <details><summary>What counts as hours?</summary><div class="answer"><p>Time Hackatime tracks while you work on your game in the Cupid editor: writing code, and (if you turn it on in the editor's settings) drawing sprites and making sound. Idle time and playing your own game don't count.</p><p>Working in a desktop editor too? Track it with Hackatime there and link that project on your game's page.</p></div></details>
      <details><summary>Do I need to know how to code?</summary><div class="answer"><p>No. Start from an example and change things until it's yours. The editor explains errors, and LÖVE is one of the friendliest ways to learn. Art and music count as making a game too.</p></div></details>
      <details><summary>Do art and music count?</summary><div class="answer"><p>Yes. The editor has a sprite editor, a sound effect maker and a music tracker. A game with great art and music is a great game. Say what you made in your devlogs so the reviewer sees it.</p></div></details>
      <details><summary>What's a devlog?</summary><div class="answer"><p>A short update on your game's page: a screenshot and a few lines about what you did. They show your progress and help the reviewer understand your hours. Post one every couple of hours of work.</p></div></details>
      <details><summary>How does review work?</summary><div class="answer"><p>When you ship, a reviewer plays the version you shipped, reads your devlogs and checks your hours. Approved: hearts land in your account. Needs changes: you get feedback, fix it and ship again. You can ship the same game again later for the new hours.</p></div></details>
      <details><summary>What can I get in the shop?</summary><div class="answer"><p>Things for making more games: hardware, art supplies, stickers and more. Look in the <a href="/shop">shop</a>. Shipping is through your Hack Club address.</p></div></details>
      <details><summary>Why do I need to verify with Hack Club?</summary><div class="answer"><p>YSWS programs are for teenagers, so Hack Club checks your age once, for all of its programs. Your details stay with Hack Club; this site only asks for your address when it has something to send you.</p></div></details>
    </div>
  </div>
</section>

<section class="band yellow">
  <div class="wrap row between">
    <h2>Your first game is one click away.</h2>
    <a class="c-btn big ink" data-editor-link href="/">Open the editor</a>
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
  <p class="lead" id="source-lead">The files in this game, for anyone to read and learn from.</p>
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
  <div class="section-title"><h1>Devlogs</h1><span class="c-label">What everyone's making, newest first</span></div>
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
    <div id="detail"><div class="empty"><h3>Pick a ship</h3><p class="muted">Open one from the queue. It's yours for a while, so nobody else reviews it at the same time.</p></div></div>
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
    <p class="lead">Cupid uses your Hack Club account. New here? Signing in makes your Hack Club account if you don't have one, and checks you're a teenager (13 to 18).</p>
    <div id="signin-error" class="notice bad mt-16" hidden></div>
    <a class="c-btn primary big" id="hc-signin" href="/auth/hackclub">Sign in with Hack Club</a>
    <p class="fine mt-16">We keep your username here and your Hack Club id. Your name, email and address stay with Hack Club; we only ask for them when we need to send you something or record a ship.</p>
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
        <span class="hint" id="username-rules">3 to 20 characters: lower-case letters, numbers, - and _.</span>
        <span class="error" data-error-for="username"></span>
      </div>
      <div class="field">
        <label for="displayName">Display name <span class="subtle">(optional)</span></label>
        <input class="c-input wide" id="displayName" name="displayName" maxlength="40">
        <span class="error" data-error-for="displayName"></span>
      </div>
      <p class="error" data-error-for="form"></p>
      <button class="c-btn primary big" type="submit">Make my account</button>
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
  <p class="lead mt-16">There's nothing here. Maybe it was deleted, or the link has a typo.</p>
  <div class="row mt-24"><a class="c-btn primary" href="/">Home</a><a class="c-btn" href="/games">Games</a></div>
</div>
''', robots=True)
print('ok')
