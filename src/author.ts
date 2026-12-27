/** Кто сделал Listo. Ссылку на LinkedIn сайт и программа показывают, только когда адрес указан */
export const AUTHOR = {
  name: 'Khodjaev Doniyor',
  linkedin: 'https://uz.linkedin.com/in/doniyor-khodjaev',
  github: 'https://github.com/DoniKhodjaev',
};

/** Страница, где написано, что изменилось в этой версии */
export const notesOf = (version: string) => `${AUTHOR.github}/listo/releases/tag/v${version}`;
