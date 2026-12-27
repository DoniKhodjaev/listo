// Счёт, акт, каталог и доверенность для снимков экрана на испанском, немецком, французском и португальском.
// Строятся по одному образцу, отличаются только слова. Все имена, номера и адреса вымышлены и те же, что в договоре: src/app/samples.ts.

import type { Lang } from '@/i18n';
import type { Papers } from './docs';

interface Goods { heads: string[]; names: [string, string, string]; count: [string, string, string]; state: [string, string] }
interface Words {
  firm: [name: string, trade: string];
  at: [address: string, phone: string, mail: string];
  goods: Goods;
  invoice: { file: string; title: string; date: string; client: string; heads: string[]; price: [string, string, string, string]; sum: [string, string, string, string]; delivery: string; total: string; due: string; valid: string };
  act: { title: string; to: string; about: string; agreed: string; copies: string; gave: string; took: string };
  catalog: { file: string; title: string; from: string; card: [string, string, string, string]; warm: [string, string, string, string]; cool: [string, string, string, string]; letters: [string, string]; order: [string, string, string] };
  proxy: { file: string; title: string; city: string; about: string; until: string; sample: string };
  signs: [seller: string, buyer: string];
  seal: string;
}

const plain = 'style="border:0;padding:0"';
const right = 'style="border:0;padding:0;text-align:right"';
const wide = 'style="text-align:justify"';
const line = '______________';
const table = (rows: string[][]) => `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table>`;
const swatch = (card: Words['catalog']['card'], name: string, code: string, color: string, ink = '#1d1d1f') =>
  `<table style="margin:0 0 6mm"><tr><td style="background:${color};color:${ink};border:0;width:62%;height:62mm;padding:5mm;font-size:17pt"><b>${name}</b></td><td style="border:0;padding:4mm 6mm">${card[0]} ${code}<br>${card.slice(1).join('<br>')}</td></tr></table>`;

function sheets(w: Words): Record<'invoice' | 'act' | 'catalog' | 'proxy', [string, string]> {
  const { goods, invoice: i, act, catalog: c, proxy: p, seal } = w;
  const [seller, buyer] = w.signs;
  const letters = (group: Words['catalog']['warm'], letter: string, colors: [string, string?][]) => `<h2>${group[0]}</h2>${colors.map(([color, ink], n) => swatch(c.card, group[n + 1], `${letter}-0${n + 1}`, color, ink)).join('')}`;
  return {
    invoice: [i.file, `
<table style="margin-bottom:1.6em"><tr><td ${plain}><b style="font-size:20pt;color:#0062c6">${w.firm[0]}</b><br>${w.firm[1]}</td><td ${right}>${w.at.join('<br>')}</td></tr></table>
<h1>${i.title}</h1>
<p>${i.date}</p>
<p>${i.client}</p>
${table([i.heads, ...[...goods.names, i.delivery].map((name, n) => [`${n + 1}`, name, ['120', '40', '6', '1'][n], i.price[n], i.sum[n]])])}
<p style="text-align:right;font-size:14pt"><b>${i.total}</b></p>
<p>${i.due}</p>
<p>${i.valid}</p>
<p style="margin-top:3em">${seller.replace('/', `${line} /`)}</p>
<p style="margin-top:1em">${seal}</p>`],
    act: [act.title, `
<h1 class="center">${act.title}</h1>
<p class="center">${act.to}</p>
<p ${wide}>${act.about}</p>
${table([goods.heads, ...goods.names.map((name, n) => [name, goods.count[n], goods.state[n ? 1 : 0]])])}
<p ${wide}>${act.agreed}</p>
<p ${wide}>${act.copies}</p>
<table style="margin-top:3em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>${act.gave}</b><br><br><br>${line} / ${seller.split('/ ')[1]}<br><br>${seal}</td><td ${plain}><b>${act.took}</b><br><br><br>${line} / ${buyer}<br><br>${seal}</td></tr></table>`],
    catalog: [c.file, `
<div style="background:#0062c6;color:#ffffff;padding:22mm 14mm;height:210mm"><h1 style="font-size:40pt;color:#ffffff">${c.title}</h1><p style="font-size:16pt">${c.from}</p></div>
<div style="page-break-before:always">${letters(c.warm, c.letters[0], [['#bf3420', '#ffffff'], ['#ffe066'], ['#f4b393']])}</div>
<div style="page-break-before:always">${letters(c.cool, c.letters[1], [['#2b3fa8', '#ffffff'], ['#9fd3bd'], ['#c9d6da']])}</div>
<div style="page-break-before:always"><h2>${c.order[0]}</h2><p>${c.order[1]}</p><p>${c.order[2]}</p></div>`],
    proxy: [p.file, `
<h1 class="center">${p.title}</h1>
<table style="margin-bottom:1.2em"><tr><td ${plain}>${p.city}</td><td ${right}>${i.date}</td></tr></table>
<p ${wide}>${p.about}</p>
${table([goods.heads.slice(0, 2), ...goods.names.map((name, n) => [name, goods.count[n]])])}
<p ${wide}>${p.until}</p>
<p style="margin-top:2.4em">${p.sample.replace('…', line)}</p>
<p style="margin-top:2.4em">${seller.replace('/', `${line} /`)}</p>
<p style="margin-top:1em">${seal}</p>`],
  };
}

const EURO = { price: ['4,90', '1,25', '7,50', '16,00'], sum: ['588,00', '50,00', '45,00', '16,00'] } satisfies Partial<Words['invoice']>;

export const PAPERS = {
  es: {
    ...sheets({
      firm: ['TILO', 'Taller de papel'],
      at: ['Calle del Ejemplo, 5, Zaragoza', '+34 000 000 000', 'almacen@example.com'],
      goods: { heads: ['Artículo', 'Cantidad', 'Estado'], names: ['Papel A4, 80 g/m²', 'Cartón para tapas', 'Tinta azul para sellos'], count: ['120 resmas', '40 hojas', '6 frascos'], state: ['embalaje intacto', 'sin observaciones'] },
      invoice: { ...EURO, file: 'Factura 42', title: 'Factura n.º 42', date: '24 de diciembre de 2026', client: '<b>Cliente:</b> Hugo Prieto, Encuadernaciones Prieto', heads: ['N.º', 'Artículo', 'Cantidad', 'Precio, €', 'Importe, €'], delivery: 'Envío', total: 'Total: 699,00 €', due: 'Importe a pagar: seiscientos noventa y nueve euros con 00 céntimos.', valid: 'Esta factura es válida durante cinco días hábiles. La mercancía se entrega una vez recibido el pago.' },
      act: { title: 'Albarán de entrega', to: 'del Contrato de suministro n.º 18, de 24 de diciembre de 2026', about: 'Taller de Papel Tilo, S.\u00a0L., ha entregado y Hugo Prieto, titular de Encuadernaciones Prieto, ha aceptado la siguiente mercancía:', agreed: 'La cantidad y la calidad de la mercancía se ajustan a las condiciones del Contrato. Ninguna de las partes tiene reclamaciones contra la otra.', copies: 'Este albarán se firma en dos ejemplares, uno para cada parte.', gave: 'Entregado por', took: 'Recibido por' },
      catalog: { file: 'Catálogo de papel', title: 'Papel de color', from: 'Taller de Papel Tilo, invierno de 2027', card: ['Ref.', 'Gramaje 120 g/m²', 'Pliego 70 × 100 cm', 'Paquete de 100 hojas'], warm: ['Colores cálidos', 'Ladrillo', 'Diente de león', 'Melocotón'], cool: ['Colores fríos', 'Tinta', 'Menta', 'Niebla'], letters: ['C', 'F'], order: ['Cómo pedir', 'Escriba a almacen@example.com e indique la referencia y el número de paquetes. Enviamos la factura el mismo día.', 'Recogida: Calle del Ejemplo, 5, Zaragoza, de 10 a 18\u00a0h.'] },
      proxy: { file: 'Autorización', title: 'Autorización n.º 7', city: 'Zaragoza', about: 'Taller de Papel Tilo, S.\u00a0L., representado por su directora, Clara Robles, autoriza a Iván Soler a recoger en el almacén el papel y el cartón de la factura n.º 42 y a firmar los albaranes.', until: 'Esta autorización no se puede ceder a terceros y es válida hasta el 31 de enero de 2027.', sample: 'Doy fe de la firma de Iván Soler …' },
      signs: ['Directora / Clara Robles', 'Hugo Prieto'],
      seal: 'Sello',
    }),
    scan: 'Escaneo, ', seal: 'Sello', second: '2. Entrega', names: ['Clara Robles', 'Hugo Prieto'], ring: { ring: 'TALLER DE PAPEL TILO, S. L.', ring2: 'PAPEL Y CARTÓN * ZARAGOZA', center: 'TILO' }, stampName: 'Taller Tilo',
  },
  de: {
    ...sheets({
      firm: ['LINDEN', 'Papierwerkstatt'],
      at: ['Musterstraße 5, Berlin', '+49 30 23125 000', 'lager@example.com'],
      goods: { heads: ['Artikel', 'Menge', 'Zustand'], names: ['A4-Papier, 80 g/m²', 'Karton für Umschläge', 'Blaue Stempelfarbe'], count: ['120 Pakete', '40 Bogen', '6 Flaschen'], state: ['Verpackung unversehrt', 'ohne Beanstandung'] },
      invoice: { ...EURO, file: 'Rechnung 42', title: 'Rechnung Nr. 42', date: '24. Dezember 2026', client: '<b>Rechnungsempfänger:</b> Thomas Richter, Buchbinderei Richter', heads: ['Nr.', 'Artikel', 'Menge', 'Preis, €', 'Betrag, €'], delivery: 'Lieferung', total: 'Gesamt: 699,00 €', due: 'Zu zahlen: sechshundertneunundneunzig Euro und 00 Cent.', valid: 'Diese Rechnung gilt fünf Bankarbeitstage. Die Ware wird nach Zahlungseingang ausgegeben.' },
      act: { title: 'Lieferschein', to: 'zum Liefervertrag Nr. 18 vom 24. Dezember 2026', about: 'Die Papierwerkstatt Linden GmbH hat folgende Ware übergeben, und Thomas Richter, Inhaber der Buchbinderei Richter, hat sie angenommen:', agreed: 'Menge und Qualität der Ware entsprechen dem Vertrag. Keine Partei erhebt Ansprüche gegen die andere.', copies: 'Dieser Lieferschein wird in zwei Ausfertigungen erstellt, eine für jede Partei.', gave: 'Übergeben von', took: 'Angenommen von' },
      catalog: { file: 'Papierkatalog', title: 'Farbiges Papier', from: 'Papierwerkstatt Linden, Winter 2027', card: ['Art.-Nr.', 'Grammatur 120 g/m²', 'Bogen 70 × 100 cm', 'Paket mit 100 Bogen'], warm: ['Warme Farben', 'Ziegel', 'Löwenzahn', 'Pfirsich'], cool: ['Kalte Farben', 'Tinte', 'Minze', 'Nebel'], letters: ['W', 'K'], order: ['So bestellen Sie', 'Schreiben Sie an lager@example.com und nennen Sie die Artikelnummer und die Anzahl der Pakete. Die Rechnung senden wir am selben Tag.', 'Abholung: Musterstraße 5, Berlin, 10 bis 18 Uhr.'] },
      proxy: { file: 'Vollmacht', title: 'Vollmacht Nr. 7', city: 'Berlin', about: 'Die Papierwerkstatt Linden GmbH, vertreten durch ihre Geschäftsführerin Greta Linden, bevollmächtigt Jonas Keller, Papier und Karton zur Rechnung Nr. 42 im Lager abzuholen und die Lieferscheine zu unterschreiben.', until: 'Diese Vollmacht ist nicht übertragbar und gilt bis zum 31. Januar 2027.', sample: 'Die Unterschrift von Jonas Keller … wird bestätigt.' },
      signs: ['Geschäftsführerin / Greta Linden', 'Thomas Richter'],
      seal: 'Stempel',
    }),
    scan: 'Scan, ', seal: 'Stempel', second: '2. Lieferung', names: ['Greta Linden', 'Thomas Richter'], ring: { ring: 'PAPIERWERKSTATT LINDEN GMBH', ring2: 'PAPIER UND KARTON * BERLIN', center: 'LINDEN' }, stampName: 'Werkstatt Linden',
  },
  fr: {
    ...sheets({
      firm: ['TILLEUL', 'Atelier du papier'],
      at: ['5 rue de l’Exemple, Nantes', '+33 2 61 91 00 00', 'stock@example.com'],
      goods: { heads: ['Article', 'Quantité', 'État'], names: ['Papier A4, 80 g/m²', 'Carton de couverture', 'Encre bleue pour tampon'], count: ['120 ramettes', '40 feuilles', '6 flacons'], state: ['emballage intact', 'sans réserve'] },
      invoice: { ...EURO, file: 'Facture 42', title: 'Facture n° 42', date: '24 décembre 2026', client: '<b>Client\u00a0:</b> Thomas Girard, Reliure Girard', heads: ['N°', 'Article', 'Quantité', 'Prix, €', 'Montant, €'], delivery: 'Livraison', total: 'Total\u00a0: 699,00 €', due: 'Montant à payer\u00a0: six cent quatre-vingt-dix-neuf euros et 00 centime.', valid: 'Cette facture est valable cinq jours ouvrés. Les marchandises sont remises dès réception du paiement.' },
      act: { title: 'Bon de livraison', to: 'du Contrat de fourniture n° 18 du 24 décembre 2026', about: 'La société Atelier du Tilleul SARL a remis et Thomas Girard, exerçant sous le nom de Reliure Girard, a accepté les marchandises suivantes\u00a0:', agreed: 'La quantité et la qualité des marchandises sont conformes au Contrat. Aucune des parties n’a de réclamation envers l’autre.', copies: 'Ce bon est établi en deux exemplaires, un pour chaque partie.', gave: 'Remis par', took: 'Reçu par' },
      catalog: { file: 'Catalogue de papier', title: 'Papier de couleur', from: 'Atelier du Tilleul, hiver 2027', card: ['Réf.', 'Grammage 120 g/m²', 'Feuille 70 × 100 cm', 'Paquet de 100 feuilles'], warm: ['Couleurs chaudes', 'Brique', 'Pissenlit', 'Pêche'], cool: ['Couleurs froides', 'Encre', 'Menthe', 'Brume'], letters: ['C', 'F'], order: ['Comment commander', 'Écrivez à stock@example.com en indiquant la référence et le nombre de paquets. Nous envoyons la facture le jour même.', 'Retrait\u00a0: 5 rue de l’Exemple, Nantes, de 10\u00a0h à 18\u00a0h.'] },
      proxy: { file: 'Procuration', title: 'Procuration n° 7', city: 'Nantes', about: 'La société Atelier du Tilleul SARL, représentée par sa gérante Claire Morel, autorise Hugo Lambert à retirer à l’entrepôt le papier et le carton de la facture n° 42 et à signer les bons de livraison.', until: 'Cette procuration ne peut être transmise à un tiers et reste valable jusqu’au 31 janvier 2027.', sample: 'Signature de Hugo Lambert … certifiée.' },
      signs: ['Gérante / Claire Morel', 'Thomas Girard'],
      seal: 'Cachet',
    }),
    scan: 'Scan, ', seal: 'Cachet', second: '2. Livraison', names: ['Claire Morel', 'Thomas Girard'], ring: { ring: 'ATELIER DU TILLEUL SARL', ring2: 'PAPIER ET CARTON * NANTES', center: 'TILLEUL' }, stampName: 'Atelier du Tilleul',
  },
  pt: {
    ...sheets({
      firm: ['TÍLIA', 'Oficina de papel'],
      at: ['Rua do Exemplo, 5, Curitiba', '+55 41 0000-0000', 'estoque@example.com'],
      goods: { heads: ['Item', 'Quantidade', 'Estado'], names: ['Papel A4, 80 g/m²', 'Papelão para capas', 'Tinta azul para carimbo'], count: ['120 resmas', '40 folhas', '6 frascos'], state: ['embalagem intacta', 'sem ressalvas'] },
      invoice: { price: ['27,90', '3,50', '18,90', '45,00'], sum: ['3.348,00', '140,00', '113,40', '45,00'], file: 'Fatura 42', title: 'Fatura nº 42', date: '24 de dezembro de 2026', client: '<b>Cliente:</b> Tomás Ribeiro, Encadernação Ribeiro', heads: ['Nº', 'Item', 'Quantidade', 'Preço, R$', 'Valor, R$'], delivery: 'Entrega', total: 'Total: R$\u00a03.646,40', due: 'Valor a pagar: três mil, seiscentos e quarenta e seis reais e quarenta centavos.', valid: 'Esta fatura é válida por cinco dias úteis. As mercadorias são liberadas após a confirmação do pagamento.' },
      act: { title: 'Termo de entrega', to: 'do Contrato de fornecimento nº 18, de 24 de dezembro de 2026', about: 'A Oficina de Papel Tília Ltda. entregou, e Tomás Ribeiro, titular da Encadernação Ribeiro, aceitou as seguintes mercadorias:', agreed: 'A quantidade e a qualidade das mercadorias estão de acordo com o Contrato. Nenhuma das partes tem reclamações contra a outra.', copies: 'Este termo é assinado em duas vias, uma para cada parte.', gave: 'Entregue por', took: 'Recebido por' },
      catalog: { file: 'Catálogo de papel', title: 'Papel colorido', from: 'Oficina de Papel Tília, verão de 2027', card: ['Cód.', 'Gramatura 120 g/m²', 'Folha 70 × 100 cm', 'Pacote com 100 folhas'], warm: ['Cores quentes', 'Tijolo', 'Dente-de-leão', 'Pêssego'], cool: ['Cores frias', 'Tinta', 'Menta', 'Névoa'], letters: ['Q', 'F'], order: ['Como pedir', 'Escreva para estoque@example.com com o código e a quantidade de pacotes. Enviamos a fatura no mesmo dia.', 'Retirada: Rua do Exemplo, 5, Curitiba, das 10h às 18h.'] },
      proxy: { file: 'Autorização', title: 'Autorização nº 7', city: 'Curitiba', about: 'A Oficina de Papel Tília Ltda., representada por sua diretora Clara Duarte, autoriza Caio Nunes a retirar no depósito o papel e o papelão da fatura nº 42 e a assinar os termos de entrega.', until: 'Esta autorização é intransferível e vale até 31 de janeiro de 2027.', sample: 'Assinatura de Caio Nunes … confirmada.' },
      signs: ['Diretora / Clara Duarte', 'Tomás Ribeiro'],
      seal: 'Carimbo',
    }),
    scan: 'Digitalização, ', seal: 'Carimbo', second: '2. Entrega', names: ['Clara Duarte', 'Tomás Ribeiro'], ring: { ring: 'OFICINA DE PAPEL TÍLIA LTDA.', ring2: 'PAPEL E PAPELÃO * CURITIBA', center: 'TÍLIA' }, stampName: 'Oficina Tília',
  },
} satisfies Partial<Record<Lang, Papers>>;
