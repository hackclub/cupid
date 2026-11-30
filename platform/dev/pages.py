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
<meta name="color-scheme" content="light">
{robots}<link rel="icon" href="/favicon.svg" type="image/svg+xml">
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
<div class="wrap page">
  <div class="home-grid">
    <div class="home-main">
      <section class="spotlight" aria-labelledby="hero-title">
        <div>
          <!--#sponsor-->
          <h1 id="hero-title">Make a game in your browser, and get real things for it.</h1>
          <p class="lead">Cupid is a Hack Club program for teenagers. You make a game with LÖVE and Lua, ship it, and get coins for the hours that you spend coding. Then you spend the coins in the shop.</p>
          <div class="hero-actions">
            <a class="c-btn big green cta" data-editor-link href="/">Start making a game</a>
            <a class="text-link" id="hero-signin" href="/signin">or sign in with Hack Club</a>
          </div>
          <p class="hero-who">For teenagers from 13 to 18. It's free.</p>
        </div>
        <a class="screen" data-template-link="starter" data-editor-link href="/" aria-label="Open Heart Catcher, an example game, in the editor">
          <svg viewBox="0 0 160 120" shape-rendering="crispEdges" aria-hidden="true">
            <rect width="160" height="120" fill="#1a0f33"/>
            <g fill="#ffffff" opacity=".7"><rect x="12" y="10" width="1" height="1"/><rect x="40" y="22" width="1" height="1"/><rect x="74" y="8" width="1" height="1"/><rect x="104" y="30" width="1" height="1"/><rect x="146" y="40" width="1" height="1"/><rect x="22" y="48" width="1" height="1"/></g>
            <g fill="#ffe9a8"><rect x="128" y="10" width="8" height="10"/><rect x="126" y="12" width="2" height="6"/><rect x="136" y="12" width="2" height="6"/></g>
            <g fill="#e6c977"><rect x="129" y="13" width="2" height="2"/><rect x="133" y="16" width="2" height="2"/></g>
            <g fill="#c97a3a"><rect x="18" y="72" width="26" height="6"/><rect x="108" y="62" width="30" height="6"/></g>
            <g fill="#ffcc66"><rect x="18" y="72" width="26" height="2"/><rect x="108" y="62" width="30" height="2"/></g>
            <rect y="100" width="160" height="20" fill="#7a4b25"/>
            <rect y="100" width="160" height="4" fill="#45b92b"/>
            <g fill="#5e3618"><rect x="10" y="108" width="2" height="2"/><rect x="38" y="113" width="2" height="2"/><rect x="70" y="109" width="2" height="2"/><rect x="98" y="114" width="2" height="2"/><rect x="132" y="110" width="2" height="2"/></g>
            <g class="fall"><path transform="translate(52 0)" fill="#ef3a7d" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
            <g class="fall b"><path transform="translate(92 0)" fill="#ff7fb2" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
            <g class="fall c"><path transform="translate(124 0)" fill="#ef3a7d" d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z"/></g>
            <g class="walk">
              <rect x="26" y="78" width="14" height="4" fill="#c97a3a"/><rect x="26" y="78" width="14" height="1" fill="#ffcc66"/>
              <rect x="29" y="82" width="8" height="7" fill="#ffd2a8"/><rect x="31" y="84" width="1" height="2" fill="#1a0f33"/><rect x="34" y="84" width="1" height="2" fill="#1a0f33"/>
              <rect x="28" y="89" width="10" height="7" fill="#2f84e0"/><rect x="29" y="96" width="3" height="4" fill="#33205e"/><rect x="34" y="96" width="3" height="4" fill="#33205e"/>
            </g>
          </svg>
          <span class="play-big" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg></span>
        </a>
      </section>

      <section class="box" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <ol class="how-list">
          <li><b>Make a game</b>Open the editor and start from a template, like <a data-template-link="starter" data-editor-link href="/">Heart Catcher</a>. Draw sprites, drag them onto a scene, and script them in Lua.</li>
          <li><b>Ship it</b>Put your code on GitHub and press Ship. A reviewer plays your game and checks your hours.</li>
          <li><b>Get coins</b>Each hour of coding that a reviewer approves earns <span data-rate>10</span>&nbsp;coins. You spend them in the shop.</li>
        </ol>
      </section>

      <section class="box" aria-labelledby="fresh" id="fresh-box" data-signed-in hidden>
        <div class="box-head"><h2 id="fresh">New games</h2><a href="/games">See all games</a></div>
        <div class="grid" id="fresh-games"></div>
      </section>

      <section class="box" id="faq" aria-labelledby="faq-title">
        <h2 id="faq-title">Frequently Asked Questions</h2>
        <div class="faq">
          <details><summary>Who can join?</summary><div class="answer"><p>Teenagers from 13 to 18, anywhere in the world. You verify your age once through Hack Club, and the same check works for every Hack Club program. You don't need to know how to code yet.</p></div></details>
          <details><summary>Which time counts?</summary><div class="answer"><p>Only the time that you spend coding. Hackatime records it while you write code in the editor. Time in the sprite, scene, sound and music editors doesn't count, and neither does idle time. AI coding tools count for at most a third of the time that they track.</p></div></details>
          <details><summary>Where does my code go?</summary><div class="answer"><p>In a public repository on GitHub. It needs a README that says what the game is and how to play it, and commits that show how the game grew, so commit as you go. Your game itself runs here, in the browser.</p></div></details>
          <details><summary>What can't I ship?</summary><div class="answer"><p>Schoolwork, work that Hack Club paid you for, block-based games such as Scratch projects, and work that you already shipped to another program. For a project from a hackathon that Hack Club didn't run, only the time after the hackathon counts.</p></div></details>
          <details><summary>What is in the shop?</summary><div class="answer"><p>Prizes that you buy with coins, like hardware, art supplies and stickers. Only approved hours earn coins. Likes and plays don't. Have a look in the <a href="/shop">shop</a>.</p></div></details>
          <details><summary>How long does Cupid run?</summary><div class="answer"><p>Two months. You can ship the same game more than once while it runs, as long as each ship adds new work.</p></div></details>
        </div>
      </section>
    </div>

    <aside class="home-side">
      <section class="box goldhead" aria-labelledby="coins-title">
        <h2 id="coins-title">Coins</h2>
        <p>You get <b data-rate>10</b>&nbsp;coins for every hour of coding that a reviewer approves.</p>
        <div class="side-cta mt-16"><a class="c-btn yellow" href="/shop">Visit the shop</a></div>
      </section>
      <section class="box" aria-labelledby="short-title">
        <h2 id="short-title">The short version</h2>
        <dl class="facts">
          <dt>Who</dt><dd>Teenagers from 13 to 18</dd>
          <dt>How long</dt><dd>Two months</dd>
          <dt>You make</dt><dd>Games in LÖVE and Lua</dd>
          <dt>What counts</dt><dd>Time that you spend coding</dd>
          <dt>Your code</dt><dd>On GitHub</dd>
        </dl>
      </section>
    </aside>
  </div>
</div>
''', 'home.js')

page('games.html', 'Games · Cupid', '''
<div class="wrap page">
  <div class="section-title"><h1>Games</h1><a class="c-btn green" data-editor-link href="/">Make a game</a></div>
  <section class="empty coming-soon" id="coming-soon" hidden>
    <h2>Coming Soon!</h2>
    <p class="muted">The games gallery isn't open yet. In the meantime, you can start making your own game.</p>
    <div class="row center mt-16"><a class="c-btn" href="/signin">Sign in with Hack Club</a></div>
  </section>
  <div id="gallery" hidden>
  <div class="toolbar">
    <form class="search" id="search" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input class="c-input" type="search" name="q" placeholder="Search games" aria-label="Search games">
    </form>
    <div class="tabs" role="group" aria-label="Sort">
      <button type="button" data-sort="new" aria-pressed="true">New</button>
      <button type="button" data-sort="popular" aria-pressed="false">Most played</button>
      <button type="button" data-sort="liked" aria-pressed="false">Most liked</button>
      <button type="button" data-sort="shipped" aria-pressed="false">Shipped</button>
    </div>
  </div>
  <div class="grid stagger" id="games" aria-live="polite"></div>
  <div class="row center mt-16"><button class="c-btn" id="more" type="button" hidden>Load more</button></div>
  </div>
</div>
''', 'gallery.js')

page('play.html', 'Play · Cupid', '''
<div class="wrap page" id="play-page">
  <div class="game-head" id="game-head"><div class="card skeleton narrow"><div class="line wide"></div><div class="line"></div></div></div>
  <div class="play-layout mt-16">
    <div>
      <div class="stage" id="stage"></div>
      <div class="stage-bar" id="stage-bar"></div>
      <div class="panel" id="about" hidden></div>
      <section class="box mt-16" aria-labelledby="log-title">
        <h2 id="log-title">Devlogs</h2>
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
  <div class="stat-row narrow" id="profile-stats"></div>
  <section class="box mt-16" aria-labelledby="games-title">
    <h2 id="games-title">Games</h2>
    <div class="grid stagger" id="games"></div>
  </section>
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
<div class="wrap page">
  <div class="section-title"><h1>Shop</h1><div id="shop-me"></div></div>
  <div id="shop-notice"></div>
  <div class="shop-grid stagger" id="items"></div>
</div>
''', 'shop.js')

page('account.html', 'Your account · Cupid', '''
<div class="wrap page">
  <div class="row between" id="account-head"><h1>Your account</h1></div>
  <div id="account-flash" class="mt-16"></div>
  <div class="acct-stack mt-24" id="account"></div>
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
