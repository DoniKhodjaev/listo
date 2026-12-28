// Субтитры к ролику с голосом для сайта, на всех его языках. Голос говорит по-английски, время строк берётся из разметки записи.
// Файлы .vtt собирает npm run film site. Переписали фразу или добавили языков — тест скажет, какой строки не хватает.
import { LANGS, solid, type Lang } from '@/i18n';
import phrases from './sound/voice-en.json';
import { Voice, type Phrase } from './voice';

type Words = Record<Exclude<Lang, 'en'>, string>;

/** Ключ: строка из записи, как её делит Voice.lines() */
const SAID: Record<string, Words> = {
  'Quick question.': { ru: 'Один вопрос.', es: 'Una pregunta rápida.', de: 'Kurze Frage.', fr: 'Une petite question.', pt: 'Uma pergunta rápida.' },
  'Where did your last PDF go?': { ru: 'Куда ушёл ваш последний PDF?', es: '¿Adónde fue a parar tu último PDF?', de: 'Wo ist Ihr letztes PDF gelandet?', fr: 'Où est parti votre dernier PDF ?', pt: 'Onde foi parar seu último PDF?' },
  'You needed one signature.': { ru: 'Нужна была одна подпись.', es: 'Necesitabas una firma.', de: 'Sie brauchten eine Unterschrift.', fr: 'Il vous fallait une signature.', pt: 'Você precisava de uma assinatura.' },
  'You got an upload bar,': { ru: 'А получили полосу загрузки,', es: 'Te tocó una barra de carga,', de: 'Sie bekamen einen Ladebalken,', fr: 'Vous avez eu droit à l’envoi,', pt: 'Recebeu uma barra de envio,' },
  'a sign-up form, a paywall…': { ru: 'форму регистрации, просьбу заплатить…', es: 'un registro, un muro de pago…', de: 'ein Anmeldeformular, eine Bezahlschranke…', fr: 'à l’inscription, à la page de paiement…', pt: 'um cadastro, uma tela de pagamento…' },
  'and your contract,': { ru: 'а ваш договор', es: 'y tu contrato', de: 'und Ihr Vertrag', fr: 'et votre contrat', pt: 'e seu contrato' },
  "sitting on somebody else's server.": { ru: 'остался лежать на чужом сервере.', es: 'se quedó en un servidor ajeno.', de: 'liegt auf einem fremden Server.', fr: 'dort sur le serveur de quelqu’un d’autre.', pt: 'foi parar no servidor de outra pessoa.' },
  'This is Listo.': { ru: 'Это Listo.', es: 'Esto es Listo.', de: 'Das ist Listo.', fr: 'Voici Listo.', pt: 'Este é o Listo.' },
  'Ninety-five tools for PDFs and images,': { ru: '95 инструментов для PDF и картинок', es: '95 herramientas para PDF e imágenes,', de: '95 Werkzeuge für PDF und Bilder,', fr: '95 outils pour les PDF et les images,', pt: '95 ferramentas para PDF e imagens,' },
  'running right on your own computer.': { ru: 'прямо на вашем компьютере.', es: 'directamente en tu ordenador.', de: 'direkt auf Ihrem Computer.', fr: 'directement sur votre ordinateur.', pt: 'direto no seu computador.' },
  'No uploads. No account.': { ru: 'Без отправки файлов. Без регистрации.', es: 'Sin subir nada. Sin cuenta.', de: 'Kein Hochladen. Kein Konto.', fr: 'Aucun envoi. Aucun compte.', pt: 'Sem enviar nada. Sem conta.' },
  'Sign it. Stamp it.': { ru: 'Подпишите. Поставьте печать.', es: 'Fírmalo. Séllalo.', de: 'Unterschreiben. Stempeln.', fr: 'Signez. Tamponnez.', pt: 'Assine. Carimbe.' },
  'Fix a typo, right on the page.': { ru: 'Исправьте опечатку прямо на листе.', es: 'Corrige una errata en la propia página.', de: 'Tippfehler auf der Seite korrigieren.', fr: 'Corrigez une faute à même la page.', pt: 'Corrija um erro direto na página.' },
  'Drag in pages from another file.': { ru: 'Перетащите страницы из другого файла.', es: 'Arrastra páginas de otro archivo.', de: 'Seiten aus anderen Dateien hereinziehen.', fr: 'Ajoutez des pages d’un autre fichier.', pt: 'Arraste páginas de outro arquivo.' },
  'Got a paper scan? Listo reads it.': { ru: 'Есть только скан? Listo его прочитает.', es: '¿Tienes un escaneo? Listo lo lee.', de: 'Nur ein Scan? Listo liest ihn.', fr: 'Un document scanné ? Listo le lit.', pt: 'Só uma digitalização? O Listo lê.' },
  'And translates it,': { ru: 'И переводит на 40 языков,', es: 'Y lo traduce a 40 idiomas', de: 'Und übersetzt in 40 Sprachen,', fr: 'Et traduit en 40 langues,', pt: 'E traduz para 40 idiomas,' },
  'with the layout still in place.': { ru: 'а вёрстка остаётся на месте.', es: 'sin perder el diseño.', de: 'und das Layout bleibt erhalten.', fr: 'sans casser la mise en page.', pt: 'sem perder o layout.' },
  "Okay. So what's the catch?": { ru: 'Хорошо. А в чём подвох?', es: 'Vale. ¿Y dónde está la trampa?', de: 'Okay. Und wo ist der Haken?', fr: 'D’accord. Et où est le piège ?', pt: 'Certo. E qual é a pegadinha?' },
  "There isn't one.": { ru: 'Его нет.', es: 'No la hay.', de: 'Es gibt keinen.', fr: 'Il n’y en a pas.', pt: 'Não tem.' },
  "It's free. It's open source.": { ru: 'Listo бесплатный. И с открытым кодом.', es: 'Es gratis. Es de código abierto.', de: 'Kostenlos. Und quelloffen.', fr: 'C’est gratuit. C’est open source.', pt: 'É grátis. É de código aberto.' },
  'Turn off the Wi-Fi,': { ru: 'Выключите Wi-Fi,', es: 'Apaga el Wi-Fi', de: 'Schalten Sie das WLAN aus,', fr: 'Coupez le Wi-Fi,', pt: 'Desligue o Wi-Fi' },
  'and it just keeps working.': { ru: 'и он просто работает дальше.', es: 'y sigue funcionando.', de: 'und es läuft einfach weiter.', fr: 'et ça continue de marcher.', pt: 'e ele continua funcionando.' },
  "So the contract's signed.": { ru: 'Итак, договор подписан.', es: 'Contrato firmado.', de: 'Vertrag unterschrieben.', fr: 'Voilà, le contrat est signé.', pt: 'Pronto: contrato assinado.' },
  "The scan's searchable.": { ru: 'По скану работает поиск.', es: 'El escaneo admite búsquedas.', de: 'Der Scan ist durchsuchbar.', fr: 'On peut chercher dans le scan.', pt: 'Dá para pesquisar no scan.' },
  'And your evening is still yours.': { ru: 'А вечер по-прежнему ваш.', es: 'Y la tarde sigue siendo tuya.', de: 'Und der Abend gehört noch Ihnen.', fr: 'Et votre soirée est toujours à vous.', pt: 'E a noite ainda é sua.' },
  "Listo. It's Spanish for ready.": { ru: 'Listo. По-испански значит «готово».', es: 'Listo. En todo el sentido de la palabra.', de: 'Listo. Spanisch für „fertig“.', fr: 'Listo. « Prêt » en espagnol.', pt: 'Listo. É “pronto” em espanhol.' },
  'And your next PDF?': { ru: 'А ваш следующий PDF?', es: '¿Y tu próximo PDF?', de: 'Und Ihr nächstes PDF?', fr: 'Et votre prochain PDF ?', pt: 'E seu próximo PDF?' },
  'It stays right where it belongs. With you.': { ru: 'Он останется там, где ему место. У вас.', es: 'Se queda donde debe estar. Contigo.', de: 'Es bleibt, wo es hingehört. Bei Ihnen.', fr: 'Il reste là où est sa place. Chez vous.', pt: 'Fica onde deve ficar. Com você.' },
};

/** Это голос не говорит, оно только на экране и только по-английски. Языков прибавляется, а запись остаётся прежней */
const SHOWN: [at: number, Words][] = [
  [33.95, { ru: 'Читает сканы на 59 языках.', es: 'Lee escaneos en 59 idiomas.', de: 'Liest Scans in 59 Sprachen.', fr: 'Lit les scans en 59 langues.', pt: 'Lê digitalizações em 59 idiomas.' }],
];

const clock = (t: number) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23);

export function vtt(lang: Lang): string {
  const lines = Voice.of(phrases as unknown as Phrase[]).lines();
  const words = (text: string, by: Words | undefined) => {
    if (lang === 'en') return text.replace(/'/g, '’');
    if (!by) throw new Error(`Нет перевода строки «${text}»`);
    return solid({ [text]: by[lang] }, lang)[text] as string;
  };
  const cues = lines.map(([from, to, text]) => ({ from, to, text: words(text, SAID[text]) }));
  if (lang !== 'en') for (const [at, by] of SHOWN) cues.push({ from: at, to: at, text: words('', by) });
  cues.sort((a, b) => a.from - b.from);
  // Перевод бывает длиннее: пусть постоит, пока его дочитают, но уйдёт до следующей строки
  const long = cues.map(({ from, to, text }, i) => ({ from, to: Math.min(Math.max(to, from + 0.6 + text.length / 16), (cues[i + 1]?.from ?? Infinity) - 0.05), text }));
  return `WEBVTT\n\n${long.map((c) => `${clock(c.from)} --> ${clock(c.to)}\n${c.text}\n`).join('\n')}`;
}
/** Все файлы: имя и содержимое */
export const files = (): [name: string, text: string][] => LANGS.map(([code]) => [`${code}.vtt`, vtt(code)]);
