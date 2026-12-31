export async function downloadHexPosition(board: SVGSVGElement): Promise<void> {
  const clone = board.cloneNode(true) as SVGSVGElement;
  const sourceElements = board.querySelectorAll('polygon, text, path, line, circle');
  clone.querySelectorAll<SVGElement>('polygon, text, path, line, circle').forEach((element, index) => {
    const style = getComputedStyle(sourceElements[index]);
    for (const property of [
      'fill',
      'stroke',
      'stroke-width',
      'font-family',
      'font-size',
      'font-weight',
      'display',
    ])
      element.style.setProperty(property, style.getPropertyValue(property));
  });
  const images = new Map<string, Promise<string>>();
  await Promise.all(
    Array.from(clone.querySelectorAll('image'), async element => {
      const href = element.getAttribute('href');
      if (!href || element.getAttribute('visibility') === 'hidden') {
        element.remove();
        return;
      }
      if (!images.has(href))
        images.set(
          href,
          fetch(href).then(
            async response => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(await response.text()),
          ),
        );
      element.setAttribute('href', await images.get(href)!);
    }),
  );
  clone.setAttribute('width', '800');
  clone.setAttribute('height', '800');
  const svgUrl = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }),
  );
  try {
    const image = new Image();
    image.src = svgUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 800;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'glinski-position.png';
    link.click();
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
