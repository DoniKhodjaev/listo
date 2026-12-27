/**
 * Надписи, у которых в документе одно значение: без остального текста переводчик ошибается в них чаще всего.
 * «Seal» у него «уплотнитель», «Bill to» — «законопроект для», а «Party A» — «вечеринка».
 * Первое английское слово строки идёт в обратный перевод с русского. Пустая клетка: переводчик справляется сам.
 * Знак «=» значит, что запись не меняет регистр: «MwSt.» так и пишут, даже среди больших букв.
 */
const COLUMNS = 'ru|es|de|fr|it|pt|pl|uk|nl|ro|tr|vi|id'.split('|');
const TABLE = `
seal|М.П.|Sello|Siegel|Cachet|Timbro|Carimbo|Pieczęć|М.П.|Stempel|Ștampila|Mühür|Đóng dấu|Stempel
stamp|Печать|Sello|Stempel|Cachet|Timbro|Carimbo|Pieczęć|Печатка|Stempel|Ștampila|Kaşe|Con dấu|Stempel
signature|Подпись|Firma|Unterschrift|Signature|Firma|Assinatura|Podpis|Підпис|Handtekening|Semnătura|İmza|Chữ ký|Tanda tangan
signatures|Подписи|Firmas|Unterschriften|Signatures|Firme|Assinaturas|Podpisy|Підписи|Handtekeningen|Semnături|İmzalar|Chữ ký|Tanda tangan
signed|Подписано|Firmado|Unterzeichnet|Signé|Firmato|Assinado|Podpisano|Підписано|Ondertekend|Semnat|İmzalandı|Đã ký|Ditandatangani
signed by|Подписал|Firmado por|Unterzeichnet von|Signé par|Firmato da|Assinado por|Podpisał|Підписав|Ondertekend door|Semnat de|İmzalayan|Người ký|Ditandatangani oleh
printed name|Расшифровка подписи|Nombre y apellidos|Name in Druckschrift|Nom en capitales|Nome in stampatello|Nome por extenso|Czytelny podpis|Розшифрування підпису|Naam in blokletters|Numele în clar|Adı soyadı|Họ và tên|Nama jelas
prepared by|Подготовил|Elaborado por|Erstellt von|Établi par|Redatto da|Elaborado por|Sporządził|Підготував|Opgesteld door|Întocmit de|Hazırlayan|Người lập|Disusun oleh
checked by|Проверил|Revisado por|Geprüft von|Vérifié par|Verificato da|Conferido por|Sprawdził|Перевірив|Gecontroleerd door|Verificat de|Kontrol eden|Người kiểm tra|Diperiksa oleh
approved by|Утвердил|Aprobado por|Genehmigt von|Approuvé par|Approvato da|Aprovado por|Zatwierdził|Затвердив|Goedgekeurd door|Aprobat de|Onaylayan|Người duyệt|Disetujui oleh
received by|Принял|Recibido por|Empfangen von|Reçu par|Ricevuto da|Recebido por|Odebrał|Отримав|Ontvangen door|Primit de|Teslim alan|Người nhận|Diterima oleh
delivered by|Сдал|Entregado por|Übergeben von|Remis par|Consegnato da|Entregue por|Wydał|Передав|Afgeleverd door|Predat de|Teslim eden|Người giao|Diserahkan oleh
date|Дата
date of birth|Дата рождения
place of birth|Место рождения
date of issue|Дата выдачи|Fecha de emisión|Ausstellungsdatum|Date de délivrance|Data di emissione|Data de emissão|Data wydania|Дата видачі|Datum van afgifte|Data emiterii|Veriliş tarihi|Ngày cấp|Tanggal terbit
issued by|Кем выдан|Emitido por|Ausgestellt von|Délivré par|Rilasciato da|Emitido por|Wydane przez|Ким видано|Afgegeven door|Eliberat de|Veren makam|Nơi cấp|Diterbitkan oleh
valid until|Действителен до|Válido hasta|Gültig bis|Valable jusqu’au|Valido fino al|Válido até|Ważne do|Дійсний до|Geldig tot|Valabil până la|Geçerlilik tarihi|Có giá trị đến|Berlaku sampai
full name|Ф. И. О.|Nombre completo|Vollständiger Name|Nom et prénom|Nome e cognome|Nome completo|Imię i nazwisko|Прізвище, ім’я, по батькові|Volledige naam|Numele și prenumele|Adı soyadı|Họ và tên|Nama lengkap
surname, first name, middle name|Фамилия, имя, отчество|Apellidos y nombre|Name, Vorname|Nom et prénoms|Cognome e nome|Sobrenome e nome|Nazwisko i imiona|Прізвище, ім’я, по батькові|Achternaam en voornamen|Numele și prenumele|Soyadı ve adı|Họ và tên|Nama lengkap
first name|Имя|Nombre|Vorname|Prénom|Nome|Nome|Imię|Ім’я|Voornaam|Prenume|Adı|Tên|Nama depan
last name/surname|Фамилия|Apellidos|Nachname|Nom|Cognome|Sobrenome|Nazwisko|Прізвище|Achternaam|Nume|Soyadı|Họ|Nama belakang
middle name|Отчество|Segundo nombre|Zweiter Vorname|Deuxième prénom|Secondo nome|Nome do meio|Drugie imię|По батькові|Tweede voornaam|Al doilea prenume|İkinci adı|Tên đệm|Nama tengah
address|Адрес
registered address|Адрес регистрации
phone|Телефон
tel.|Тел.|Tel.|Tel.|Tél.|Tel.|Tel.|Tel.|Тел.|Tel.|Tel.|Tel.|ĐT|Telp.
mobile|Мобильный телефон|Móvil|Mobil|Portable|Cellulare|Celular|Telefon komórkowy|Мобільний телефон|Mobiel|Mobil|Cep telefonu|Di động|Ponsel
fax|Факс|Fax|Fax|Fax|Fax|Fax|Faks|Факс|Fax|Fax|Faks|Fax|Faks
email/e-mail|Эл. почта|Correo electrónico|E-Mail|E-mail|E-mail|E-mail|E-mail|Ел. пошта|E-mail|E-mail|E-posta|Email|Email
website|Сайт
page|Страница
total|Итого|Total|Gesamt|Total|Totale|Total|Razem|Разом|Totaal|Total|Toplam|Tổng cộng|Total
grand total|Всего|Total general|Gesamtsumme|Total général|Totale complessivo|Total geral|Łącznie|Усього|Eindtotaal|Total general|Genel toplam|Tổng cộng|Total keseluruhan
subtotal|Промежуточный итог|Subtotal|Zwischensumme|Sous-total|Subtotale|Subtotal|Suma częściowa|Проміжний підсумок|Subtotaal|Subtotal|Ara toplam|Tạm tính|Subtotal
total due|Всего к оплате|Total a pagar|Gesamtbetrag|Total à payer|Totale da pagare|Total a pagar|Razem do zapłaty|Усього до сплати|Totaal te betalen|Total de plată|Ödenecek tutar|Tổng phải trả|Total tagihan
balance due|К оплате|Saldo pendiente|Offener Betrag|Reste à payer|Saldo da pagare|Saldo a pagar|Do zapłaty|До сплати|Te betalen|Rest de plată|Kalan tutar|Còn phải trả|Sisa tagihan
amount|Сумма|Importe|Betrag|Montant|Importo|Valor|Kwota|Сума|Bedrag|Suma|Tutar|Số tiền|Jumlah
quantity|Количество|Cantidad|Menge|Quantité|Quantità|Quantidade|Ilość|Кількість|Aantal|Cantitate|Miktar|Số lượng|Jumlah
qty/qty.|Кол-во|Cant.|Menge|Qté|Q.tà|Qtd.|Ilość|К-сть|Aantal|Cant.|Miktar|SL|Jml.
price|Цена|Precio|Preis|Prix|Prezzo|Preço|Cena|Ціна|Prijs|Preț|Fiyat|Giá|Harga
unit price|Цена за единицу|Precio unitario|Einzelpreis|Prix unitaire|Prezzo unitario|Preço unitário|Cena jednostkowa|Ціна за одиницю|Prijs per eenheid|Preț unitar|Birim fiyat|Đơn giá|Harga satuan
unit|Ед. изм.|Unidad|Einheit|Unité|Unità|Unidade|J.m.|Од. вим.|Eenheid|U.M.|Birim|ĐVT|Satuan
item/item name|Наименование|Artículo|Artikel|Article|Articolo|Item|Nazwa|Найменування|Artikel|Articol|Ürün|Mặt hàng|Barang
description|Описание
discount|Скидка|Descuento|Rabatt|Remise|Sconto|Desconto|Rabat|Знижка|Korting|Reducere|İndirim|Giảm giá|Diskon
tax|Налог|Impuesto|Steuer|Taxe|Imposta|Imposto|Podatek|Податок|Belasting|Impozit|Vergi|Thuế|Pajak
vat|НДС|IVA|=MwSt.|TVA|IVA|IVA|VAT|ПДВ|=btw|TVA|KDV|VAT|PPN
invoice|Счёт|Factura|Rechnung|Facture|Fattura|Fatura|Faktura|Рахунок|Factuur|Factură|Fatura|Hóa đơn|Faktur
receipt|Квитанция|Recibo|Quittung|Reçu|Ricevuta|Recibo|Pokwitowanie|Квитанція|Kwitantie|Chitanță|Makbuz|Biên lai|Kuitansi
due date|Срок оплаты|Fecha de vencimiento|Fälligkeitsdatum|Date d’échéance|Data di scadenza|Data de vencimento|Termin płatności|Термін оплати|Vervaldatum|Data scadenței|Son ödeme tarihi|Ngày đến hạn|Tanggal jatuh tempo
bill to|Плательщик|Facturar a|Rechnung an|Facturer à|Fatturare a|Cobrar de|Nabywca|Платник|Factuur aan|Facturat către|Fatura edilen|Bên thanh toán|Ditagihkan kepada
ship to|Получатель|Enviar a|Lieferung an|Livrer à|Spedire a|Enviar para|Odbiorca|Отримувач|Verzenden naar|Livrare către|Teslimat adresi|Giao đến|Kirim ke
supplier|Поставщик|Proveedor|Lieferant|Fournisseur|Fornitore|Fornecedor|Dostawca|Постачальник|Leverancier|Furnizor|Tedarikçi|Nhà cung cấp|Pemasok
buyer|Покупатель|Comprador|Käufer|Acheteur|Acquirente|Comprador|Kupujący|Покупець|Koper|Cumpărător|Alıcı|Bên mua|Pembeli
seller|Продавец|Vendedor|Verkäufer|Vendeur|Venditore|Vendedor|Sprzedawca|Продавець|Verkoper|Vânzător|Satıcı|Bên bán|Penjual
customer|Заказчик|Cliente|Kunde|Client|Cliente|Cliente|Zamawiający|Замовник|Klant|Client|Müşteri|Khách hàng|Pelanggan
client|Клиент|Cliente|Kunde|Client|Cliente|Cliente|Klient|Клієнт|Klant|Client|Müşteri|Khách hàng|Klien
contractor|Исполнитель|Contratista|Auftragnehmer|Prestataire|Appaltatore|Contratado|Wykonawca|Виконавець|Opdrachtnemer|Contractant|Yüklenici|Nhà thầu|Kontraktor
tenant|Арендатор|Arrendatario|Mieter|Locataire|Conduttore|Locatário|Najemca|Орендар|Huurder|Chiriaș|Kiracı|Bên thuê|Penyewa
landlord|Арендодатель|Arrendador|Vermieter|Bailleur|Locatore|Locador|Wynajmujący|Орендодавець|Verhuurder|Proprietar|Kiraya veren|Bên cho thuê|Pemilik
borrower|Заёмщик|Prestatario|Darlehensnehmer|Emprunteur|Mutuatario|Mutuário|Pożyczkobiorca|Позичальник|Kredietnemer|Împrumutat|Borç alan|Bên vay|Peminjam
lender|Займодавец|Prestamista|Darlehensgeber|Prêteur|Mutuante|Mutuante|Pożyczkodawca|Позикодавець|Kredietgever|Împrumutător|Borç veren|Bên cho vay|Pemberi pinjaman
employer|Работодатель|Empleador|Arbeitgeber|Employeur|Datore di lavoro|Empregador|Pracodawca|Роботодавець|Werkgever|Angajator|İşveren|Người sử dụng lao động|Pemberi kerja
employee|Работник|Empleado|Arbeitnehmer|Salarié|Dipendente|Empregado|Pracownik|Працівник|Werknemer|Angajat|Çalışan|Người lao động|Karyawan
party a|Сторона А|Parte A|Partei A|Partie A|Parte A|Parte A|Strona A|Сторона А|Partij A|Partea A|Taraf A|Bên A|Pihak A
party b|Сторона Б|Parte B|Partei B|Partie B|Parte B|Parte B|Strona B|Сторона Б|Partij B|Partea B|Taraf B|Bên B|Pihak B
director|Директор|Director|Direktor|Directeur|Direttore|Diretor|Dyrektor|Директор|Directeur|Director|Müdür|Giám đốc|Direktur
general director|Генеральный директор|Director general|Geschäftsführer|Directeur général|Direttore generale|Diretor-geral|Dyrektor generalny|Генеральний директор|Algemeen directeur|Director general|Genel müdür|Tổng giám đốc|Direktur utama
chief accountant|Главный бухгалтер|Contador jefe|Hauptbuchhalter|Chef comptable|Capo contabile|Contador-chefe|Główny księgowy|Головний бухгалтер|Hoofdboekhouder|Contabil-șef|Baş muhasebeci|Kế toán trưởng|Kepala akuntan
position|Должность|Cargo|Position|Fonction|Qualifica|Cargo|Stanowisko|Посада|Functie|Funcția|Görevi|Chức vụ|Jabatan
department|Отдел|Departamento|Abteilung|Service|Reparto|Departamento|Dział|Відділ|Afdeling|Departament|Bölüm|Phòng ban|Departemen
company|Компания|Empresa|Unternehmen|Société|Azienda|Empresa|Firma|Компанія|Bedrijf|Companie|Şirket|Công ty|Perusahaan
contents/table of contents|Содержание|Índice|Inhalt|Sommaire|Indice|Sumário|Spis treści|Зміст|Inhoud|Cuprins|İçindekiler|Mục lục|Daftar isi
how to get there/how to find us|Как добраться|Cómo llegar|Anfahrt|Comment venir|Come arrivare|Como chegar|Jak dojechać|Як дістатися|Routebeschrijving|Cum ajungeți|Nasıl gidilir|Cách đến|Petunjuk arah
chapter|Глава
section|Раздел|Sección|Abschnitt|Section|Sezione|Seção|Część|Розділ|Sectie|Secțiunea|Bölüm|Phần|Bagian
appendix/annex|Приложение|Anexo|Anhang|Annexe|Allegato|Anexo|Załącznik|Додаток|Bijlage|Anexă|Ek|Phụ lục|Lampiran
figure|Рисунок|Figura|Abbildung|Figure|Figura|Figura|Rysunek|Рисунок|Afbeelding|Figura|Şekil|Hình|Gambar
note|Примечание
notes|Примечания|Notas|Anmerkungen|Notes|Note|Notas|Uwagi|Примітки|Opmerkingen|Note|Notlar|Ghi chú|Catatan
yes|Да|Sí|Ja|Oui|Sì|Sim|Tak|Так|Ja|Da|Evet|Có|Ya
no|Нет|No|Nein|Non|No|Não|Nie|Ні|Nee|Nu|Hayır|Không|Tidak
approved|Утверждаю|Aprobado|Genehmigt|Approuvé|Approvato|Aprovado|Zatwierdzono|Затверджено|Goedgekeurd|Aprobat|Onaylandı|Đã phê duyệt|Disetujui
agreed|Согласовано|Acordado|Vereinbart|Accepté|Concordato|De acordo|Uzgodniono|Погоджено|Akkoord|De acord|Kabul edildi|Đồng ý|Disepakati
draft|Черновик|Borrador|Entwurf|Projet|Bozza|Rascunho|Projekt|Чернетка|Concept|Proiect|Taslak|Bản nháp|Draf
sample|Образец|Muestra|Muster|Spécimen|Campione|Amostra|Wzór|Зразок|Voorbeeld|Model|Örnek|Mẫu|Contoh
copy|Копия|Copia|Kopie|Copie|Copia|Cópia|Kopia|Копія|Kopie|Copie|Suret|Bản sao|Salinan
original|Оригинал|Original|Original|Original|Originale|Original|Oryginał|Оригінал|Origineel|Original|Asıl|Bản gốc|Asli
confidential|Конфиденциально|Confidencial|Vertraulich|Confidentiel|Riservato|Confidencial|Poufne|Конфіденційно|Vertrouwelijk|Confidențial|Gizli|Bảo mật|Rahasia
urgent|Срочно|Urgente|Dringend|Urgent|Urgente|Urgente|Pilne|Терміново|Dringend|Urgent|Acil|Khẩn|Mendesak
paid|Оплачено|Pagado|Bezahlt|Payé|Pagato|Pago|Zapłacono|Сплачено|Betaald|Plătit|Ödendi|Đã thanh toán|Lunas
to|Кому|Para|An|À|A|Para|Do|Кому|Aan|Către|Kime|Đến|Kepada
from|От кого|De|Von|De|Da|De|Od|Від кого|Van|De la|Kimden|Từ|Dari
subject|Тема|Asunto|Betreff|Objet|Oggetto|Assunto|Temat|Тема|Onderwerp|Subiect|Konu|Chủ đề|Perihal
nationality/citizenship|Гражданство|Nacionalidad|Staatsangehörigkeit|Nationalité|Cittadinanza|Nacionalidade|Obywatelstwo|Громадянство|Nationaliteit|Cetățenie|Uyruğu|Quốc tịch|Kewarganegaraan
sex|Пол|Sexo|Geschlecht|Sexe|Sesso|Sexo|Płeć|Стать|Geslacht|Sex|Cinsiyeti|Giới tính|Jenis kelamin
male|Мужской|Masculino|Männlich|Masculin|Maschile|Masculino|Mężczyzna|Чоловіча|Man|Masculin|Erkek|Nam|Laki-laki
female|Женский|Femenino|Weiblich|Féminin|Femminile|Feminino|Kobieta|Жіноча|Vrouw|Feminin|Kadın|Nữ|Perempuan
country|Страна
city|Город
street|Улица|Calle|Straße|Rue|Via|Rua|Ulica|Вулиця|Straat|Strada|Sokak|Đường|Jalan
postcode/zip code/zip|Почтовый индекс|Código postal|Postleitzahl|Code postal|CAP|Código postal|Kod pocztowy|Поштовий індекс|Postcode|Cod poștal|Posta kodu|Mã bưu chính|Kode pos
passport|Паспорт|Pasaporte|Reisepass|Passeport|Passaporto|Passaporte|Paszport|Паспорт|Paspoort|Pașaport|Pasaport|Hộ chiếu|Paspor
bank details|Банковские реквизиты|Datos bancarios|Bankverbindung|Coordonnées bancaires|Coordinate bancarie|Dados bancários|Dane bankowe|Банківські реквізити|Bankgegevens|Date bancare|Banka bilgileri|Thông tin ngân hàng|Rincian bank
account number/account no.|Номер счёта|Número de cuenta|Kontonummer|Numéro de compte|Numero di conto|Número da conta|Numer konta|Номер рахунку|Rekeningnummer|Număr de cont|Hesap numarası|Số tài khoản|Nomor rekening
liability|Ответственность
delivery|Доставка
warranty|Гарантия
power of attorney|Доверенность|Poder|Vollmacht|Procuration|Procura|Procuração|Pełnomocnictwo|Довіреність|Volmacht|Procură|Vekaletname|Giấy ủy quyền|Surat kuasa
number|Номер|Número|Nummer|Numéro|Numero|Número|Numer|Номер|Nummer|Număr|Numara|Số|Nomor
no.|№|N.º|Nr.|N°|N.|N.º|Nr|№|Nr.|Nr.|No.|Số|No.
`;

export const LABELS = TABLE.trim().split('\n').map((row) => {
  const [en, ...cells] = row.split('|');
  return { en: en.split('/'), to: Object.fromEntries(cells.map((x, i) => [COLUMNS[i], x]).filter(([, x]) => x)) as Record<string, string> };
});
