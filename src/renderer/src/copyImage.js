export async function copyImageToClipboard(url) {
  const png = (async () => {
    const response = await fetch(await url);
    if (!response.ok) throw new Error("图片读取失败");
    const bitmap = await createImageBitmap(await response.blob());
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("图片转换失败")), "image/png"));
    } finally { bitmap.close(); }
  })();
  return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
