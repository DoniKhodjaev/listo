import { describe, expect, it } from 'vitest';
import { already, tongue } from '@/core/tongue';

/** По два предложения из письма и объявления: столько букв бывает даже в коротком документе */
const SAMPLES: [code: string, text: string][] = [
  ['en', 'We have received your letter and would like to thank you for your interest in our company. Dear neighbours, there will be no hot water in the building on Tuesday from nine in the morning until four in the afternoon.'],
  ['de', 'Wir haben Ihren Brief erhalten und bedanken uns für Ihr Interesse an unserem Unternehmen. Liebe Nachbarn, es wird kein heißes Wasser im Gebäude am Dienstag von neun Uhr morgens bis vier Uhr nachmittags geben.'],
  ['fr', 'Nous avons reçu votre lettre et tenons à vous remercier de votre intérêt pour notre entreprise. Chers voisins, il n’y aura pas d’eau chaude dans le bâtiment le mardi à partir de neuf heures du matin jusqu’à quatre heures de l’après-midi.'],
  ['es', 'Hemos recibido su carta y nos gustaría darle las gracias por su interés en nuestra empresa. Queridos vecinos, no habrá agua caliente en el edificio el martes desde las nueve de la mañana hasta las cuatro de la tarde.'],
  ['it', 'Abbiamo ricevuto la tua lettera e vorremmo ringraziarti per il tuo interesse per la nostra azienda. Cari vicini, non ci sarà acqua calda nell’edificio martedì dalle nove del mattino fino alle quattro del pomeriggio.'],
  ['pt', 'Recebemos sua carta e gostaríamos de agradecer pelo seu interesse em nossa empresa. Queridos vizinhos, não haverá água quente no prédio na terça-feira, das nove da manhã, até as quatro da tarde.'],
  ['pl', 'Otrzymaliśmy Twój list i chcielibyśmy podziękować za zainteresowanie naszą firmą. Drodzy sąsiedzi, w budynku nie będzie ciepłej wody we wtorek od dziewiątej rano do czwartego po południu.'],
  ['cs', 'Obdrželi jsme Váš dopis a rádi bychom Vám poděkovali za Váš zájem o naši společnost. Vážení sousedé, v budově nebude v úterý teplá voda od devíti ráno až do čtyř odpoledne.'],
  ['sk', 'Dostali sme váš list a chceli by sme vám poďakovať za váš záujem o našu spoločnosť. Vážení susedia, v utorok nebude v budove žiadna horúca voda od deviatich ráno do štyroch popoludní.'],
  ['nl', 'Wij hebben uw brief ontvangen en willen u bedanken voor uw interesse in ons bedrijf. Beste buren, er is geen warm water in het gebouw op dinsdag van negen uur ’s ochtends tot vier uur in de middag.'],
  ['sv', 'Vi har fått ditt brev och vill tacka dig för ditt intresse för vårt företag. Kära grannar, det kommer inte att finnas något varmt vatten i byggnaden på tisdag från nio på morgonen till fyra på eftermiddagen.'],
  ['da', 'Vi har modtaget dit brev og vil gerne takke dig for din interesse i vores virksomhed. Kære naboer, der vil ikke være varmt vand i bygningen på tirsdag fra ni om morgenen indtil fire om eftermiddagen.'],
  ['nb', 'Vi har mottatt brevet ditt og vil gjerne takke deg for din interesse for vårt selskap. Kjære naboer, det blir ikke varmt vann i bygningen tirsdag fra ni om morgenen til fire om ettermiddagen.'],
  ['fi', 'Olemme saaneet kirjeenne ja haluamme kiittää teitä kiinnostuksestanne yritystämme kohtaan. Rakkaat naapurit, rakennuksessa ei ole tiistaina kuumaa vettä aamuyhdeksästä iltapäivällä neljään.'],
  ['et', 'Oleme saanud teie kirja ja soovime teid tänada huvi eest meie ettevõtte vastu. Kallid naabrid, teisipäeval ei ole hoones kuuma vett alates üheksast hommikul kuni neljani pärastlõunal.'],
  ['lv', 'Mēs esam saņēmuši jūsu vēstuli un vēlamies pateikties jums par jūsu interesi par mūsu uzņēmumu. Cienījamie kaimiņi, nebūs karstā ūdens ēkā otrdien no deviņiem no rīta līdz četriem pēcpusdienā.'],
  ['lt', 'Mes gavome jūsų laišką ir norėtume padėkoti už jūsų susidomėjimą mūsų įmone. Brangūs kaimynai, antradienį nuo devinto ryto iki ketvirtos po pietų pastate nebus karšto vandens.'],
  ['hu', 'Megkaptuk a levelét, és szeretnénk megköszönni a cégünk iránti érdeklődését. Kedves szomszédok, kedd reggel kilenctől délután négyig nem lesz meleg víz az épületben.'],
  ['ro', 'Am primit scrisoarea dvs. și dorim să vă mulțumim pentru interesul dvs. față de compania noastră. Dragi vecini, nu va fi apă caldă în clădire marți de la nouă dimineața până la patru după-amiaza.'],
  ['tr', 'Mektubunuzu aldık ve şirketimize olan ilginiz için teşekkür ederiz. Sevgili komşular, Salı günü sabah dokuzdan öğleden sonra dörde kadar binada sıcak su olmayacak.'],
  ['hr', 'Primili smo vaše pismo i želimo vam zahvaliti na interesu za našu tvrtku. Dragi susjedi, u zgradi neće biti tople vode u utorak od devet ujutro do četiri popodne.'],
  ['bs', 'Dobili smo Vaše pismo i zahvaljujemo Vam se na saradnji u našoj kompaniji. Poštovajte komšije, u zgradi u utorak neće biti tople vode od devet ujutro do četiri popodne.'],
  ['sl', 'Prejeli smo vaše pismo in se vam zahvaljujemo za vaše zanimanje za naše podjetje. Dragi sosedje, v stavbi v torek ne bo tople vode od devetih zjutraj do štirih popoldne.'],
  ['vi', 'Chúng tôi đã nhận được thư của bạn và muốn cảm ơn bạn đã quan tâm đến công ty chúng tôi. Hàng xóm thân mến, sẽ không có nước nóng trong tòa nhà vào thứ Ba từ chín giờ sáng cho đến bốn giờ chiều.'],
  ['id', 'Kami telah menerima surat Anda dan ingin mengucapkan terima kasih atas minat Anda di perusahaan kami. Tetangga yang terhormat, tidak akan ada air panas di gedung pada hari Selasa dari jam sembilan pagi sampai jam empat sore.'],
  ['ca', 'Hem rebut la seva carta i volem agrair-li el seu interès en la nostra empresa. Benvolguts veïns, dimarts no hi haurà aigua calenta a l’edifici des de les nou del matí fins a les quatre de la tarda.'],
  ['gl', 'Recibimos a súa carta e queremos agradecer o seu interese na nosa empresa. Estimados veciños, non haberá auga quente no edificio o martes desde as nove da mañá ata as catro da tarde.'],
  ['eu', 'Zure gutuna jaso dugu eta eskerrak eman nahi dizkizugu gure enpresarekiko duzun interesagatik. Bizilagun maiteak, asteartean ez da ur berorik egongo eraikinean goizeko bederatzietatik arratsaldeko lauak arte.'],
  ['sq', 'Ne kemi marrë letrën tuaj dhe dëshirojmë t’ju falënderojmë për interesin tuaj në kompaninë tonë. Të dashur fqinjë, nuk do të ketë ujë të nxehtë në ndërtesë të martën nga nëntë të mëngjesit deri në katër pasdite.'],
  ['af', 'Ons het jou brief ontvang en wil jou graag bedank vir jou belangstelling in ons maatskappy. Geagte bure, daar sal Dinsdag van nege in die oggend tot vier die middag geen warm water in die gebou wees nie.'],
  ['ms', 'Kami telah menerima surat anda dan ingin mengucapkan terima kasih atas minat anda di syarikat kami. Jiran-jiran yang dihormati, tidak akan ada air panas di dalam bangunan pada hari Selasa daripada sembilan pagi hingga empat petang.'],
  ['tl', 'Natanggap namin ang iyong liham at nais naming pasalamatan ka para sa iyong interes sa aming kumpanya. Mahal na mga kapitbahay, walang mainit na tubig sa gusali sa Martes mula alas-nuwebe ng umaga hanggang alas-kuwatro ng hapon.'],
  ['az', 'Məktubunuzu aldıq və şirkətimizə olan marağınız üçün sizə təşəkkür edirik. Hörmətli qonşular, çərşənbə axşamı doqquzdan axşama qədər binada isti su olmayacaq.'],
  ['is', 'Við höfum fengið bréfið þitt og viljum þakka þér fyrir áhuga þinn á fyrirtækinu okkar. Kæru nágrannar, það verður ekkert heitt vatn í húsinu á þriðjudag frá níu í morgun til fjögurra í hádegi.'],
  ['el', 'Λάβαμε την επιστολή σας και θα θέλαμε να σας ευχαριστήσουμε για το ενδιαφέρον σας για την εταιρεία μας. Αγαπητοί γείτονες, δεν θα υπάρχει ζεστό νερό στο κτίριο την Τρίτη από εννέα το πρωί μέχρι τέσσερις το απόγευμα.'],
  ['ru', 'Мы получили Ваше письмо и хотели бы поблагодарить Вас за интерес к нашей компании. Дорогие соседи, во вторник в здании не будет горячей воды с девяти утра до четырех во второй половине дня.'],
  ['uk', 'Ми отримали ваш лист і хотіли б подякувати вам за інтерес до нашої компанії. Дорогі сусіди, у вівторок у будівлі не буде гарячої води з дев’ятої ранку до четвертої години дня.'],
  ['be', 'Мы атрымалі ваш ліст і хацелі б падзякаваць вас за цікавасць да нашай кампаніі. Паважаныя суседзі, гарачай вады ў будынку ў аўторак з дзевяці раніцы да чатырох гадзін дня не будзе.'],
  ['bg', 'Получихме Вашето писмо и бихме искали да Ви благодарим за интереса към нашата компания. Скъпи съседи, във вторник няма да има топла вода в сградата от девет сутринта до четири следобед.'],
  ['sr', 'Примили смо ваше писмо и желимо да вам се захвалимо на интересовању за нашу компанију. Поштовани суседи, у згради у уторак неће бити топле воде од девет ујутру до четири поподне.'],
];
/** Боснийский и хорватский пишут почти одинаково, и по короткому тексту их не различить */
const same = (code: string) => (code === 'bs' ? 'hr' : code);
const CYRILLIC = ['ru', 'uk', 'be', 'bg', 'sr'];

describe('язык документа', () => {
  it.each(SAMPLES)('%s', (code, text) => {
    expect(tongue(text)).toBe(same(code));
  });

  it.each([
    ['ru', 'Поставщик обязуется передать товар в течение десяти дней.'],
    ['uk', 'Постачальник зобовʼязується передати товар її власнику протягом десяти днів.'],
    ['be', 'Пастаўшчык павінен перадаць тавар на працягу дзесяці дзён.'],
    ['bg', 'Продавачът трябва да предаде стоката в срок от десет дни.'],
    ['sr', 'Продавац мора да испоручи робу у року од десет дана.'],
    ['en', 'The Supplier will deliver the goods within ten working days of the deposit.'],
    ['de', 'Der Lieferant ist verpflichtet, die Ware innerhalb von zehn Tagen zu liefern.'],
    ['fr', 'Le fournisseur doit livrer les marchandises dans les dix jours qui suivent.'],
    ['es', 'El proveedor entregará los productos en un plazo de diez días para el comprador.'],
    ['ja', '供給者は、商品を十日以内に引き渡すものとします。'],
    ['zh', '供应商应在十个工作日内交付货物。'],
    ['ar', 'يلتزم المورد بتسليم البضائع خلال عشرة أيام'],
    ['', '12 345,67'],
  ])('одно предложение: %s', (code, text) => {
    expect(tongue(text)).toBe(code);
  });

  // Похожие языки отличают несколько слов и букв
  it.each([
    ['ms', 'Syarikat mesti membayar wang ini sebelum hari Jumaat kerana tempoh kontrak sudah tamat.'],
    ['id', 'Perusahaan harus membayar uang ini sebelum hari Jumat karena masa kontrak sudah berakhir.'],
    ['nb', 'Selgeren må levere varene innen to uker etter at avtalen er undertegnet.'],
    ['da', 'Sælgeren skal levere varerne inden to uger, efter at aftalen er underskrevet.'],
    ['sv', 'Säljaren ska leverera varorna inom två veckor efter att avtalet har undertecknats.'],
    ['af', 'Die koper moet die geld binne twee weke betaal nadat hulle die kontrak geteken het.'],
    ['nl', 'De koper moet het geld binnen twee weken betalen nadat zij het contract hebben getekend.'],
    ['gl', 'O comprador debe pagar o prezo nun prazo de dez días e non pode facer cambios.'],
    ['pt', 'O comprador deve pagar o preço em um prazo de dez dias e não pode fazer alterações.'],
    ['ca', 'El comprador ha de pagar el preu en un termini de deu dies i no pot fer canvis.'],
    ['sk', 'Kupujúci musí zaplatiť cenu do desiatich dní, keď sa zmluva podpíše.'],
    ['cs', 'Kupující musí zaplatit cenu do deseti dnů, když se smlouva podepíše.'],
    ['sl', 'Kupec mora plačati ceno v desetih dneh, ko je pogodba podpisana.'],
    ['hr', 'Kupac mora platiti cijenu u roku od deset dana kada je ugovor potpisan.'],
    ['et', 'Ostja peab maksma hinna kümne päeva jooksul, kui leping on alla kirjutatud.'],
    ['fi', 'Ostajan on maksettava hinta kymmenen päivän kuluessa, kun sopimus on allekirjoitettu.'],
    ['az', 'Alıcı müqavilə imzalandıqdan sonra on gün ərzində qiyməti ödəməlidir.'],
    ['tr', 'Alıcı, sözleşme imzalandıktan sonra on gün içinde bedeli ödemelidir.'],
  ])('похожие языки: %s', (code, text) => {
    expect(tongue(text)).toBe(code);
  });

  // В счёте почти нет связного текста, только подписи, числа и коды
  it.each([
    ['en', 'INVOICE No. 2026-118 Date: 5 May 2026 Bill to: Northwind Ltd Description Qty Unit price Amount Office chair 4 120.00 480.00 Desk lamp 2 35.00 70.00 Subtotal 550.00 VAT 20% 110.00 Total due 660.00 Payment within 14 days IBAN GB29 NWBK 6016 1331 9268 19'],
    ['de', 'RECHNUNG Nr. 2026-118 Datum: 5. Mai 2026 Kunde: Nordwind GmbH Bezeichnung Menge Einzelpreis Betrag Bürostuhl 4 120,00 480,00 Schreibtischlampe 2 35,00 70,00 Zwischensumme 550,00 MwSt. 19 % 104,50 Gesamtbetrag 654,50 Zahlbar innerhalb 14 Tagen IBAN DE89 3704 0044 0532 0130 00'],
    ['fr', 'FACTURE N° 2026-118 Date : 5 mai 2026 Client : Vent du Nord SARL Désignation Quantité Prix unitaire Montant Chaise de bureau 4 120,00 480,00 Lampe 2 35,00 70,00 Total HT 550,00 TVA 20 % 110,00 Total TTC 660,00 Paiement sous 14 jours'],
    ['es', 'FACTURA N.º 2026-118 Fecha: 5 de mayo de 2026 Cliente: Viento Norte S.L. Descripción Cantidad Precio Importe Silla de oficina 4 120,00 480,00 Lámpara 2 35,00 70,00 Base imponible 550,00 IVA 21 % 115,50 Total 665,50 Pago a 14 días'],
    ['it', 'FATTURA n. 2026-118 Data: 5 maggio 2026 Cliente: Vento del Nord S.r.l. Descrizione Quantità Prezzo unitario Importo Sedia da ufficio 4 120,00 480,00 Lampada 2 35,00 70,00 Imponibile 550,00 IVA 22 % 121,00 Totale 671,00 Pagamento a 14 giorni'],
    ['pt', 'FATURA N.º 2026-118 Data: 5 de maio de 2026 Cliente: Vento Norte Lda. Descrição Quantidade Preço unitário Valor Cadeira de escritório 4 120,00 480,00 Candeeiro 2 35,00 70,00 Subtotal 550,00 IVA 23 % 126,50 Total a pagar 676,50 Pagamento em 14 dias'],
    ['pl', 'FAKTURA nr 2026-118 Data wystawienia: 5 maja 2026 Nabywca: Wiatr Sp. z o.o. Nazwa towaru Ilość Cena netto Wartość Krzesło biurowe 4 120,00 480,00 Lampa 2 35,00 70,00 Razem netto 550,00 VAT 23% 126,50 Do zapłaty 676,50 Termin płatności 14 dni'],
    ['tr', 'FATURA No: 2026-118 Tarih: 5 Mayıs 2026 Müşteri: Kuzey Rüzgarı Ltd. Şti. Açıklama Miktar Birim fiyat Tutar Ofis koltuğu 4 120,00 480,00 Masa lambası 2 35,00 70,00 Ara toplam 550,00 KDV %20 110,00 Genel toplam 660,00 Ödeme 14 gün içinde'],
    ['nl', 'FACTUUR nr. 2026-118 Datum: 5 mei 2026 Klant: Noordenwind BV Omschrijving Aantal Prijs Bedrag Bureaustoel 4 120,00 480,00 Lamp 2 35,00 70,00 Subtotaal 550,00 Btw 21% 115,50 Totaal te betalen 665,50 Betaling binnen 14 dagen'],
    ['cs', 'FAKTURA č. 2026-118 Datum vystavení: 5. května 2026 Odběratel: Severní vítr s.r.o. Název Množství Cena Částka Kancelářská židle 4 120,00 480,00 Lampa 2 35,00 70,00 Základ daně 550,00 DPH 21 % 115,50 Celkem k úhradě 665,50 Splatnost 14 dní'],
    ['sv', 'FAKTURA nr 2026-118 Datum: 5 maj 2026 Kund: Nordanvind AB Beskrivning Antal Pris Belopp Kontorsstol 4 120,00 480,00 Lampa 2 35,00 70,00 Delsumma 550,00 Moms 25 % 137,50 Att betala 687,50 Betalas inom 14 dagar'],
    ['nb', 'FAKTURA nr. 2026-118 Dato: 5. mai 2026 Kunde: Nordavind AS Beskrivelse Antall Pris Beløp Kontorstol 4 120,00 480,00 Lampe 2 35,00 70,00 Delsum 550,00 MVA 25 % 137,50 Å betale 687,50 Betales innen 14 dager'],
    ['fi', 'LASKU nro 2026-118 Päivämäärä: 5.5.2026 Asiakas: Pohjatuuli Oy Kuvaus Määrä Hinta Summa Toimistotuoli 4 120,00 480,00 Lamppu 2 35,00 70,00 Välisumma 550,00 ALV 25,5 % 140,25 Yhteensä 690,25 Maksuaika 14 päivää'],
    ['hu', 'SZÁMLA száma: 2026-118 Kelt: 2026. május 5. Vevő: Északi Szél Kft. Megnevezés Mennyiség Egységár Összeg Irodai szék 4 120,00 480,00 Lámpa 2 35,00 70,00 Nettó összesen 550,00 ÁFA 27% 148,50 Fizetendő 698,50 Fizetési határidő 14 nap'],
    ['ro', 'FACTURĂ nr. 2026-118 Data: 5 mai 2026 Client: Vântul de Nord SRL Denumire Cantitate Preț unitar Valoare Scaun de birou 4 120,00 480,00 Lampă 2 35,00 70,00 Subtotal 550,00 TVA 21% 115,50 Total de plată 665,50 Termen de plată 14 zile'],
    ['hr', 'RAČUN br. 2026-118 Datum: 5. svibnja 2026. Kupac: Sjeverni vjetar d.o.o. Opis Količina Cijena Iznos Uredska stolica 4 120,00 480,00 Lampa 2 35,00 70,00 Osnovica 550,00 PDV 25 % 137,50 Ukupno za platiti 687,50 Rok plaćanja 14 dana'],
    ['ru', 'СЧЁТ № 2026-118 от 5 мая 2026 г. Покупатель: ООО «Северный ветер» Наименование Количество Цена Сумма Кресло офисное 4 120,00 480,00 Лампа 2 35,00 70,00 Итого 550,00 НДС 20 % 110,00 Всего к оплате 660,00 Оплата в течение 14 дней'],
    ['uk', 'РАХУНОК № 2026-118 від 5 травня 2026 р. Покупець: ТОВ «Північний вітер» Найменування Кількість Ціна Сума Крісло офісне 4 120,00 480,00 Лампа 2 35,00 70,00 Разом 550,00 ПДВ 20 % 110,00 Всього до сплати 660,00 Оплата протягом 14 днів'],
    ['bg', 'ФАКТУРА № 2026-118 Дата: 5 май 2026 г. Получател: Северен вятър ООД Наименование Количество Цена Стойност Офис стол 4 120,00 480,00 Лампа 2 35,00 70,00 Данъчна основа 550,00 ДДС 20 % 110,00 Сума за плащане 660,00 Срок за плащане 14 дни'],
    ['id', 'FAKTUR No. 2026-118 Tanggal: 5 Mei 2026 Pelanggan: PT Angin Utara Uraian Jumlah Harga satuan Total Kursi kantor 4 120,00 480,00 Lampu 2 35,00 70,00 Subtotal 550,00 PPN 11% 60,50 Jumlah yang harus dibayar 610,50 Pembayaran dalam 14 hari'],
  ])('короткий счёт: %s', (code, text) => {
    expect(tongue(text)).toBe(code);
  });

  it('сербский латиницей читает словарь, общий с хорватским', () => {
    expect(tongue('Kupac mora da plati cenu u roku od deset dana od dana kada je ugovor potpisan.')).toBe('hr');
  });

  it('узбекский не путает с турецким и казахским: словаря для него нет, и об этом надо сказать', () => {
    expect(tongue('Xaridor shartnoma imzolangandan keyin o‘n kun ichida narxni to‘lashi kerak va bu haqda sotuvchiga xabar beradi.')).toBe('uz');
    expect(tongue('Харидор шартнома имзолангандан кейин ўн кун ичида нархни тўлаши керак ва бу ҳақда сотувчига хабар беради.')).toBe('uz');
    expect(tongue('Сатып алушы келісімшартқа қол қойылғаннан кейін он күн ішінде бағасын төлеуі керек.')).toBe('kk');
  });

  it('фамилии с чужими буквами язык не меняют', () => {
    expect(tongue('Mr Çağlar Şahin and Ms Zoë Łukasiewicz will meet Mr Señor Núñez at the office on Monday.')).toBe('en');
    expect(tongue('Herr Çelik und Frau Nowakówna haben den Vertrag mit Herrn Søren Kjær unterschrieben.')).toBe('de');
  });
});

describe('кусок уже переведён', () => {
  const close = SAMPLES.flatMap(([from]) => SAMPLES.filter(([to]) => same(to) !== same(from) && CYRILLIC.includes(to) === CYRILLIC.includes(from)).map(([to]) => [from, to] as const));
  const text = Object.fromEntries(SAMPLES);

  it('вторую колонку договора узнаёт в любой паре языков', () => {
    expect(close.filter(([from, to]) => !already(text[to], from, to)).map((x) => x.join('→'))).toEqual([]);
  });

  it('сам документ за перевод не принимает', () => {
    expect(close.filter(([from, to]) => already(text[from], from, to)).map((x) => x.join('→'))).toEqual([]);
  });

  it('хорватский и боснийский друг за друга не выдаёт', () => {
    expect(already(text.bs, 'hr', 'bs')).toBe(false);
    expect(already(text.hr, 'hr', 'bs')).toBe(false);
    expect(already(text.bs, 'en', 'bs')).toBe(true);
    expect(already(text.bs, 'ru', 'bs')).toBe(true);
  });

  it('короткую надпись переводит всегда: по двум-трём словам язык не узнать', () => {
    expect(already('Total amount', 'de', 'en')).toBe(false);
    expect(already('der Betrag und die Frist', 'en', 'de')).toBe(false);
  });
});
