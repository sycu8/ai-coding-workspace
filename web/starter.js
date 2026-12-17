const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grove · Among the pines</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
<canvas id="sky"></canvas>
<header><b><svg viewBox="0 0 40 32" width="33" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 28L15 5l14 23H2M18 28L30 10l9 18H18"/></svg> grove.</b><a href="#more">Explore →</a></header>
<section>
<small>DA LAT &nbsp; / &nbsp; VIETNAM</small>
<h1>Among<br>the pines.</h1>
<p>A quiet place in the hills, where morning starts with sunlight and birdsong.</p>
<button id="see">Explore now <span>→</span></button>
</section>
<footer>01 &nbsp; ━━━━━ &nbsp; 03 <div><button aria-label="Previous" id="prev">←</button> <button aria-label="Next" id="next">→</button></div></footer>
</main>
<article id="more"><small>YOUR TRIP</small><h2>Stay close to nature.</h2><p>Walk the trails, make coffee and watch the clouds drift through the valley.</p><a href="#">↑ Back to top</a></article>
<script src="app.js"></script>
</body>
</html>`
const css = `*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;font-family:Arial,sans-serif;background:#fff9ef;color:#203d32}
main{min-height:max(100svh,480px);overflow:hidden;position:relative;display:flex;flex-direction:column;justify-content:space-between;padding:6% 7% 5%;isolation:isolate}
canvas{position:absolute;inset:0;width:100%;height:100%;z-index:-2}
main:after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,transparent 28%,#09292110 38%,#06282190 68%,#041d19a6)}
header,footer,b{display:flex;align-items:center;justify-content:space-between}
b{font-size:27px;letter-spacing:-1.8px;gap:7px}
a{font-size:13px;color:inherit;text-decoration:none;font-weight:600}
section,footer{color:#fffdf4}
section{margin-top:23vh}
small,footer{font-size:10px;letter-spacing:2px;font-weight:600}
h1,h2{font:normal clamp(42px,10.6vw,88px)/1 Georgia,serif;letter-spacing:-.05em;margin:14px 0}
p{max-width:295px;font-size:14px;line-height:1.55}
button{border:none;border-radius:32px;background:#fffaf0;padding:12px 19px;color:#183c30;font-weight:600;cursor:pointer}
span{padding-left:12px;font-size:17px}
footer{margin-top:30px}
footer button{border:1px solid #fffa;background:transparent;color:white;padding:0;width:34px;height:34px;font-size:16px}
article{padding:60px 8%;min-height:60vh}
@media(max-height:590px){section{margin-top:14vh}h1{font-size:48px}}`
function scene() {
  const canvas = document.querySelector('canvas'),
    c = canvas.getContext('2d')
  let slide = 0
  function draw() {
    if (!canvas.clientWidth) return
    let seed = 2468 + slide * 45
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const w = (canvas.width = 1100),
      h = (canvas.height = Math.min(2300, Math.round((w * canvas.clientHeight) / canvas.clientWidth)))
    let sky = c.createLinearGradient(0, 0, 0, h * 0.6)
    sky.addColorStop(0, ['#93b9bd', '#aeb7d9', '#efd3cb'][slide])
    sky.addColorStop(0.52, '#ffe2b2')
    sky.addColorStop(0.85, '#ffab6d')
    c.fillStyle = sky
    c.fillRect(0, 0, w, h)
    let sun = c.createRadialGradient(770, h * 0.272, 70, 770, h * 0.272, 330)
    sun.addColorStop(0, '#fff5bf')
    sun.addColorStop(0.02, '#ffde9080')
    sun.addColorStop(1, '#ffbc7500')
    c.fillStyle = sun
    c.fillRect(0, 0, w, h)
    for (let i = 0; i < 140; i++) {
      c.fillStyle = '#fff9dd15'
      c.beginPath()
      c.ellipse(rand() * w, rand() * h * 0.38, rand() * 210, rand() * 6, 0, 0, 7)
      c.fill()
    }
    function pine(x, y, s, color) {
      c.fillStyle = color
      c.fillRect(x - s * 0.004, y - s, s * 0.008, s)
      for (let j = 1; j < 18; j++) {
        let d = (s * j) / 19,
          t = y - s + d
        c.beginPath()
        c.moveTo(x, t - s * 0.14)
        for (let k = -1; k <= 1; k += 0.2)
          c.lineTo(x + k * d * (0.12 + rand() * 0.1), t + Math.abs(k) * s * 0.06 - rand() * s * 0.055)
        c.fill()
      }
    }
    const colors = [
      '#c19672',
      '#b28561',
      '#94765b',
      '#6a7060',
      '#475e51',
      '#294a40',
      '#123b31',
      '#092d25',
    ]
    for (let j = 0; j < 8; j++) {
      let f = rand() * 8
      function height(x) {
        return (
          h *
          (0.35 +
            0.065 * j +
            Math.sin(x / 280 + f) * 0.067 +
            Math.cos(x / 87 + f) * 0.018 +
            Math.cos(x / 30 + f) * 0.006 +
            Math.sin(x / 9) * 0.003)
        )
      }
      c.beginPath()
      c.moveTo(0, h)
      for (let x = 0; x <= w; x++) c.lineTo(x, height(x) - rand() * (j + 1) * 2)
      c.lineTo(w, h)
      c.closePath()
      c.fillStyle = colors[j]
      c.fill()
      if (j > 2)
        for (let x = 0; x < w; x += 3 + rand() * 7)
          pine(x, height(x) + 10, (j - 1) ** 2 * (rand() * 3 + 0.3) + 10, colors[j])
      if (j < 6) {
        let fog = c.createLinearGradient(0, h * (0.29 + j * 0.065), 0, h * (0.5 + j * 0.065))
        fog.addColorStop(0, '#fff0c500')
        fog.addColorStop(1, '#ffe6bcbb')
        c.fillStyle = fog
        c.fillRect(0, 0, w, h)
      }
    }
    for (let i = 0; i < 20; i++) pine(w - rand() * 240, h + 50, rand() * h * 0.44 + 80, '#092e25')
    const pix = c.getImageData(0, 0, w, h)
    for (let i = 0; i < pix.data.length; i += 4) {
      let n = (rand() - 0.5) * 17
      for (let k = 0; k < 3; k++) pix.data[i + k] += n
    }
    c.putImageData(pix, 0, 0)
  }
  function change(n) {
    slide = (slide + n + 3) % 3
    document.querySelector('footer').firstChild.textContent = '0' + (slide + 1) + '   ━━━━━   03 '
    document.querySelector('h1').innerHTML = [
      'Among<br>the pines.',
      'Sunrise<br>on the hill.',
      'Into the<br>morning mist.',
    ][slide]
    draw()
  }
  document.querySelector('#see').onclick = () => document.querySelector('article').scrollIntoView()
  document.querySelector('#prev').onclick = () => change(-1)
  document.querySelector('#next').onclick = () => change(1)
  window.onresize = draw
  draw()
}
export const starter = {
  'index.html': html,
  'style.css': css,
  'app.js': '(' + scene.toString() + ')()',
  'README.md':
    '# Grove · Sample project\n\nA Da Lat travel page in HTML, CSS and Canvas.\n\nEdit index.html or style.css to preview changes.\nOpen GitHub in the sidebar to switch projects.',
}
