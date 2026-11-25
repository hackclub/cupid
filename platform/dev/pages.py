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
  <div class="wrap">
    <!--#sponsor-->
    <h1 id="hero-title">Make a game in your browser, and get real things for it.</h1>
    <p class="lead">Write the code, draw the sprites and make the music, all in one tab. Each hour of work that a reviewer approves is worth <b data-rate>10</b>&nbsp;hearts, which you spend in the shop.</p>
    <div class="hero-actions">
      <a class="c-btn big primary cta" data-editor-link href="/">Open the editor</a>
      <a class="text-link" id="hero-signin" href="/signin">or sign in with Hack Club</a>
    </div>
    <p class="fine hero-who">For teenagers from 13 to 18.</p>
  </div>
</section>

<section class="home-how" aria-labelledby="how">
  <div class="wrap">
    <h2 id="how">How it works</h2>
    <ol class="how-list">
      <li>Make a game in the editor. You can start from <a data-template-link="starter" data-editor-link href="/">Heart Catcher</a>, a small example.</li>
      <li>Track your time with Hackatime, and keep your code in a public repository.</li>
      <li>Ship it. A reviewer plays it, and each approved hour earns <b data-rate>10</b>&nbsp;hearts.</li>
    </ol>
  </div>
</section>

<section class="home-games" aria-labelledby="fresh">
  <div class="wrap">
    <div class="section-title"><h2 id="fresh">Recent games</h2><a class="text-link" href="/games">See all</a></div>
    <div class="grid" id="fresh-games"></div>
  </div>
</section>

<section class="home-faq" id="faq" aria-labelledby="faq-title">
  <div class="wrap">
    <h2 id="faq-title">Questions</h2>
    <div class="faq">
      <details><summary>Who can join?</summary><div class="answer"><p>Teenagers from 13 to 18, anywhere in the world. You verify your age once through Hack Club, and the same check works for every Hack Club program. You don't need to know how to code yet.</p></div></details>
      <details><summary>Which time counts?</summary><div class="answer"><p>The time that Hackatime tracks while you work on your game. Art and music count for up to 30% of the hours of a ship. AI coding tools count for at most a third of the time that they track. Time when you are idle doesn't count.</p></div></details>
      <details><summary>Where does my code go?</summary><div class="answer"><p>In a public repository, for example on GitHub. It needs a README that says what the game is and how to play it, and commits that show how the game grew, so commit as you go.</p></div></details>
      <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work that Hack Club paid you for, block-based games such as Scratch projects, and work that you already shipped to another program. For a project from a hackathon that Hack Club didn't run, only the time after the hackathon counts.</p></div></details>
      <details><summary>What is in the shop?</summary><div class="answer"><p>Things that help you make more games, like hardware, art supplies and stickers. Have a look in the <a href="/shop">shop</a>.</p></div></details>
    </div>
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
