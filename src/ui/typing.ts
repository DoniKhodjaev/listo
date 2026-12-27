type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * Событие о набранном доходит до программы не сразу, а Safari по дороге успевает выполнить то, что ждало своей очереди.
 * Пришёл, скажем, ответ хранилища, экран перерисовался, и React вернул в поле прежний текст: о новом он ещё не знает.
 * Потом он сравнивает поле с прежним текстом, разницы не видит, и набранное пропадает. Поэтому запоминаем его в самом
 * начале пути и возвращаем у самого поля, до того как событие дойдёт до React.
 */
export function watchTyping(): void {
  let typed = '';
  let caret: number | null = null;
  function back(this: Field): void {
    if (this.value === typed) return;
    // Запись в поле React подменил своей и решил бы, что это значение поставил сам. Берём настоящую
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), 'value')!.set!.call(this, typed);
    if (caret !== null) (this as HTMLInputElement).setSelectionRange(caret, caret);
  }
  for (const type of ['input', 'change']) addEventListener(type, (e) => {
    const field = e.target as Field;
    if (!field.matches?.('input, textarea, select:not([multiple])')) return;
    typed = field.value;
    caret = 'selectionStart' in field ? field.selectionStart : null;
    field.addEventListener(type, back, { once: true });
  }, true);
}
