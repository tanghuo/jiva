export function characterBinding(count, qwen) {
  if (!count) return '';
  const sheets = qwen ? Array.from({ length: count }, (_, i) => `<image${i + 1}>`).join('、') : '所附设定图';
  return `主角的外观和整套服饰只取自${sheets}。逐件保留原款式、剪裁、配色、材质、图案、穿法、层次、覆盖范围、鞋袜和配饰，不增减、不替换、不混搭。衣物随姿态自然形变，按取景和遮挡呈现。其他人物的衣着只属于各自。构图、人物关系与大小、透视和光影按下文还原。\n`;
}

// Only change a generated prefix. The rest is portable across engines and characters.
export function rebindCharacter(prompt, count, qwen, previousCount = count) {
  for (const indexed of [false, true]) {
    const prefix = characterBinding(previousCount, indexed);
    if (prefix && prompt.startsWith(prefix)) return characterBinding(count, qwen) + prompt.slice(prefix.length);
  }
  return prompt;
}
