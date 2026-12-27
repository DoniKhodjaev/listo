/** Кто сделал Listo. Ссылку на LinkedIn сайт и программа показывают, только когда адрес указан */
export const AUTHOR = {
  name: 'Khodjaev Doniyor',
  linkedin: 'https://uz.linkedin.com/in/doniyor-khodjaev',
  github: 'https://github.com/DoniKhodjaev',
};

/** Страница, где написано, что изменилось в этой версии */
export const notesOf = (version: string) => `${AUTHOR.github}/listo/releases/tag/v${version}`;
/** Как пользоваться командой listo. Документы в репозитории есть на английском и русском */
export const commandsOf = (lang: string) => `${AUTHOR.github}/listo/blob/main/docs/COMMAND-LINE${lang === 'ru' ? '.ru' : ''}.md`;
