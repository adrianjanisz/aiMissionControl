// Drawn pictures for the fake agents: a small web page, a little different each time.
const HUES = [212, 28, 160, 332, 48, 268];

/** Page number `n` as { id, name, width, height, url }. */
export function drawPicture(n, name = '', [width, height] = [1280, 800]) {
  const canvas = document.createElement('canvas');
  // Drawn at half size: these only have to look like something.
  [canvas.width, canvas.height] = [width / 2, height / 2];
  const paint = canvas.getContext('2d');
  const hue = HUES[n % HUES.length];
  const box = (color, x, y, w, h) => {
    paint.fillStyle = color;
    paint.fillRect(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height);
  };
  box(n % 2 ? '#f4f1ea' : '#12151c', 0, 0, 1, 1);
  box(`hsl(${hue} 60% 42%)`, 0, 0, 1, 0.1);
  box(`hsl(${hue} 45% 60%)`, 0.08, 0.18, 0.84, 0.3);
  for (let card = 0; card < 3; card++) box(`hsl(${hue + card * 24} 30% ${n % 2 ? 78 : 30}%)`, 0.08 + card * 0.29, 0.56, 0.26, 0.32);
  paint.fillStyle = '#fff';
  paint.font = `600 ${canvas.height * 0.12}px sans-serif`;
  paint.fillText(`Page ${n + 1}`, canvas.width * 0.12, canvas.height * 0.37);
  return { id: `demo-${n}.png`, name, width, height, url: canvas.toDataURL('image/png') };
}
