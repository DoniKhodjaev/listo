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

/** Те же надписи на остальных языках: здесь переводчик ошибается чаще, поэтому заполнены все клетки */
const MORE: [columns: string, table: string][] = [
  ['be|bg|sr|bs|hr|sl|cs|sk', `
seal|М.П.|М.П.|М.П.|M.P.|M.P.|Žig|Razítko|Pečiatka
stamp|Пячатка|Печат|Печат|Pečat|Pečat|Žig|Razítko|Pečiatka
signature|Подпіс|Подпис|Потпис|Potpis|Potpis|Podpis|Podpis|Podpis
signatures|Подпісы|Подписи|Потписи|Potpisi|Potpisi|Podpisi|Podpisy|Podpisy
signed|Падпісана|Подписано|Потписано|Potpisano|Potpisano|Podpisano|Podepsáno|Podpísané
signed by|Падпісаў|Подписал|Потписао|Potpisao|Potpisao|Podpisal|Podepsal|Podpísal
printed name|Расшыфроўка подпісу|Име с печатни букви|Име штампаним словима|Ime štampanim slovima|Ime tiskanim slovima|Ime s tiskanimi črkami|Jméno hůlkovým písmem|Meno paličkovým písmom
prepared by|Падрыхтаваў|Изготвил|Припремио|Pripremio|Pripremio|Pripravil|Vypracoval|Vypracoval
checked by|Праверыў|Проверил|Проверио|Provjerio|Provjerio|Pregledal|Zkontroloval|Skontroloval
approved by|Зацвердзіў|Одобрил|Одобрио|Odobrio|Odobrio|Odobril|Schválil|Schválil
received by|Атрымаў|Получил|Примио|Primio|Primio|Prevzel|Převzal|Prevzal
delivered by|Перадаў|Предал|Предао|Predao|Predao|Predal|Předal|Odovzdal
date|Дата|Дата|Датум|Datum|Datum|Datum|Datum|Dátum
date of birth|Дата нараджэння|Дата на раждане|Датум рођења|Datum rođenja|Datum rođenja|Datum rojstva|Datum narození|Dátum narodenia
place of birth|Месца нараджэння|Място на раждане|Место рођења|Mjesto rođenja|Mjesto rođenja|Kraj rojstva|Místo narození|Miesto narodenia
date of issue|Дата выдачы|Дата на издаване|Датум издавања|Datum izdavanja|Datum izdavanja|Datum izdaje|Datum vydání|Dátum vydania
issued by|Кім выдадзена|Издаден от|Издао|Izdao|Izdao|Izdal|Vydal|Vydal
valid until|Сапраўдны да|Валиден до|Важи до|Važi do|Vrijedi do|Veljavno do|Platnost do|Platnosť do
full name|Прозвішча, імя, імя па бацьку|Трите имена|Име и презиме|Ime i prezime|Ime i prezime|Ime in priimek|Jméno a příjmení|Meno a priezvisko
surname, first name, middle name|Прозвішча, імя, імя па бацьку|Фамилия, име, презиме|Презиме, име, средње име|Prezime, ime, srednje ime|Prezime, ime, srednje ime|Priimek, ime, srednje ime|Příjmení, jméno, druhé jméno|Priezvisko, meno, druhé meno
first name|Імя|Име|Име|Ime|Ime|Ime|Jméno|Meno
last name|Прозвішча|Фамилия|Презиме|Prezime|Prezime|Priimek|Příjmení|Priezvisko
middle name|Імя па бацьку|Презиме|Средње име|Srednje ime|Srednje ime|Srednje ime|Druhé jméno|Druhé meno
address|Адрас|Адрес|Адреса|Adresa|Adresa|Naslov|Adresa|Adresa
registered address|Адрас рэгістрацыі|Адрес на регистрация|Регистрована адреса|Registrovana adresa|Registrirana adresa|Naslov sedeža|Adresa sídla|Adresa sídla
phone|Тэлефон|Телефон|Телефон|Telefon|Telefon|Telefon|Telefon|Telefón
tel.|Тэл.|Тел.|Тел.|Tel.|Tel.|Tel.|Tel.|Tel.
mobile|Мабільны тэлефон|Мобилен телефон|Мобилни телефон|Mobitel|Mobitel|Mobilni telefon|Mobil|Mobil
fax|Факс|Факс|Факс|Faks|Faks|Faks|Fax|Fax
email|Эл. пошта|Имейл|Имејл|E-mail|E-pošta|E-pošta|E-mail|E-mail
website|Сайт|Уебсайт|Веб-сајт|Web stranica|Web-stranica|Spletna stran|Web|Web
page|Старонка|Страница|Страна|Stranica|Stranica|Stran|Strana|Strana
total|Разам|Общо|Укупно|Ukupno|Ukupno|Skupaj|Celkem|Spolu
grand total|Усяго|Обща сума|Свеукупно|Sveukupno|Sveukupno|Skupni znesek|Celkový součet|Celkový súčet
subtotal|Прамежкавы вынік|Междинна сума|Међузбир|Međuzbir|Međuzbroj|Vmesna vsota|Mezisoučet|Medzisúčet
total due|Усяго да аплаты|Общо за плащане|Укупно за плаћање|Ukupno za plaćanje|Ukupno za plaćanje|Skupaj za plačilo|Celkem k úhradě|Celkom na úhradu
balance due|Да аплаты|Остатък за плащане|Преостало за плаћање|Preostalo za plaćanje|Preostalo za plaćanje|Preostalo za plačilo|Zbývá uhradit|Zostáva uhradiť
amount|Сума|Сума|Износ|Iznos|Iznos|Znesek|Částka|Suma
quantity|Колькасць|Количество|Количина|Količina|Količina|Količina|Množství|Množstvo
qty|К-сць|К-во|Кол.|Kol.|Kol.|Kol.|Množ.|Množ.
price|Цана|Цена|Цена|Cijena|Cijena|Cena|Cena|Cena
unit price|Цана за адзінку|Единична цена|Јединична цена|Jedinična cijena|Jedinična cijena|Cena na enoto|Jednotková cena|Jednotková cena
unit|Адз. вым.|Мярка|Јед. мере|Jed. mjere|Jed. mjere|Enota|Jednotka|Jednotka
item|Найменне|Наименование|Назив|Naziv|Naziv|Artikel|Položka|Položka
description|Апісанне|Описание|Опис|Opis|Opis|Opis|Popis|Opis
discount|Зніжка|Отстъпка|Попуст|Popust|Popust|Popust|Sleva|Zľava
tax|Падатак|Данък|Порез|Porez|Porez|Davek|Daň|Daň
vat|ПДВ|ДДС|ПДВ|PDV|PDV|DDV|DPH|DPH
invoice|Рахунак|Фактура|Фактура|Faktura|Račun|Račun|Faktura|Faktúra
receipt|Квітанцыя|Разписка|Признаница|Priznanica|Priznanica|Potrdilo|Účtenka|Potvrdenka
due date|Тэрмін аплаты|Срок за плащане|Рок плаћања|Rok plaćanja|Datum dospijeća|Rok plačila|Datum splatnosti|Dátum splatnosti
bill to|Плацельшчык|Платец|Платилац|Platilac|Platitelj|Plačnik|Fakturační adresa|Fakturačná adresa
ship to|Атрымальнік|Получател|Прималац|Primalac|Primatelj|Prejemnik|Dodací adresa|Dodacia adresa
supplier|Пастаўшчык|Доставчик|Добављач|Dobavljač|Dobavljač|Dobavitelj|Dodavatel|Dodávateľ
buyer|Пакупнік|Купувач|Купац|Kupac|Kupac|Kupec|Kupující|Kupujúci
seller|Прадавец|Продавач|Продавац|Prodavac|Prodavatelj|Prodajalec|Prodávající|Predávajúci
customer|Заказчык|Клиент|Наручилац|Naručilac|Naručitelj|Naročnik|Zákazník|Zákazník
client|Кліент|Клиент|Клијент|Klijent|Klijent|Stranka|Klient|Klient
contractor|Выканаўца|Изпълнител|Извођач|Izvođač|Izvođač|Izvajalec|Zhotovitel|Zhotoviteľ
tenant|Арандатар|Наемател|Закупац|Zakupac|Najmoprimac|Najemnik|Nájemce|Nájomca
landlord|Арэндадавец|Наемодател|Закуподавац|Zakupodavac|Najmodavac|Najemodajalec|Pronajímatel|Prenajímateľ
borrower|Пазычальнік|Заемополучател|Зајмопримац|Zajmoprimac|Zajmoprimac|Posojilojemalec|Dlužník|Dlžník
lender|Пазыкадавец|Заемодател|Зајмодавац|Zajmodavac|Zajmodavac|Posojilodajalec|Věřitel|Veriteľ
employer|Наймальнік|Работодател|Послодавац|Poslodavac|Poslodavac|Delodajalec|Zaměstnavatel|Zamestnávateľ
employee|Работнік|Служител|Запослени|Zaposlenik|Zaposlenik|Delavec|Zaměstnanec|Zamestnanec
party a|Бок А|Страна А|Страна А|Strana A|Strana A|Stranka A|Strana A|Strana A
party b|Бок Б|Страна Б|Страна Б|Strana B|Strana B|Stranka B|Strana B|Strana B
director|Дырэктар|Директор|Директор|Direktor|Direktor|Direktor|Ředitel|Riaditeľ
general director|Генеральны дырэктар|Генерален директор|Генерални директор|Generalni direktor|Glavni direktor|Generalni direktor|Generální ředitel|Generálny riaditeľ
chief accountant|Галоўны бухгалтар|Главен счетоводител|Главни рачуновођа|Glavni računovođa|Glavni računovođa|Glavni računovodja|Hlavní účetní|Hlavný účtovník
position|Пасада|Длъжност|Радно место|Radno mjesto|Radno mjesto|Delovno mesto|Pozice|Pozícia
department|Аддзел|Отдел|Одељење|Odjel|Odjel|Oddelek|Oddělení|Oddelenie
company|Кампанія|Фирма|Компанија|Kompanija|Tvrtka|Podjetje|Společnost|Spoločnosť
contents|Змест|Съдържание|Садржај|Sadržaj|Sadržaj|Kazalo|Obsah|Obsah
how to get there|Як дабрацца|Как да стигнете|Како доћи|Kako doći|Kako doći|Kako do nas|Jak se k nám dostanete|Ako sa k nám dostanete
chapter|Глава|Глава|Поглавље|Poglavlje|Poglavlje|Poglavje|Kapitola|Kapitola
section|Раздзел|Раздел|Одељак|Odjeljak|Odjeljak|Razdelek|Oddíl|Oddiel
appendix|Дадатак|Приложение|Прилог|Prilog|Prilog|Priloga|Příloha|Príloha
figure|Малюнак|Фигура|Слика|Slika|Slika|Slika|Obrázek|Obrázok
note|Заўвага|Забележка|Напомена|Napomena|Napomena|Opomba|Poznámka|Poznámka
notes|Заўвагі|Забележки|Напомене|Napomene|Napomene|Opombe|Poznámky|Poznámky
yes|Так|Да|Да|Da|Da|Da|Ano|Áno
no|Не|Не|Не|Ne|Ne|Ne|Ne|Nie
approved|Зацверджана|Одобрено|Одобрено|Odobreno|Odobreno|Odobreno|Schváleno|Schválené
agreed|Узгоднена|Съгласувано|Сагласно|Saglasno|Suglasno|Dogovorjeno|Odsouhlaseno|Odsúhlasené
draft|Чарнавік|Чернова|Нацрт|Nacrt|Nacrt|Osnutek|Návrh|Návrh
sample|Узор|Образец|Узорак|Uzorak|Uzorak|Vzorec|Vzor|Vzor
copy|Копія|Копие|Копија|Kopija|Kopija|Kopija|Kopie|Kópia
original|Арыгінал|Оригинал|Оригинал|Original|Izvornik|Izvirnik|Originál|Originál
confidential|Канфідэнцыйна|Поверително|Поверљиво|Povjerljivo|Povjerljivo|Zaupno|Důvěrné|Dôverné
urgent|Тэрмінова|Спешно|Хитно|Hitno|Hitno|Nujno|Naléhavé|Naliehavé
paid|Аплачана|Платено|Плаћено|Plaćeno|Plaćeno|Plačano|Zaplaceno|Zaplatené
to|Каму|До|За|Za|Za|Za|Komu|Komu
from|Ад каго|От|Од|Od|Od|Od|Od|Od
subject|Тэма|Относно|Предмет|Predmet|Predmet|Zadeva|Předmět|Predmet
nationality|Грамадзянства|Гражданство|Држављанство|Državljanstvo|Državljanstvo|Državljanstvo|Státní příslušnost|Štátna príslušnosť
sex|Пол|Пол|Пол|Spol|Spol|Spol|Pohlaví|Pohlavie
male|Мужчынскі|Мъж|Мушки|Muški|Muški|Moški|Muž|Muž
female|Жаночы|Жена|Женски|Ženski|Ženski|Ženski|Žena|Žena
country|Краіна|Държава|Држава|Država|Država|Država|Země|Krajina
city|Горад|Град|Град|Grad|Grad|Mesto|Město|Mesto
street|Вуліца|Улица|Улица|Ulica|Ulica|Ulica|Ulice|Ulica
postcode|Паштовы індэкс|Пощенски код|Поштански број|Poštanski broj|Poštanski broj|Poštna številka|PSČ|PSČ
passport|Пашпарт|Паспорт|Пасош|Pasoš|Putovnica|Potni list|Cestovní pas|Cestovný pas
bank details|Банкаўскія рэквізіты|Банкови данни|Подаци о банци|Podaci o banci|Podaci o banci|Bančni podatki|Bankovní spojení|Bankové spojenie
account number|Нумар рахунку|Номер на сметка|Број рачуна|Broj računa|Broj računa|Številka računa|Číslo účtu|Číslo účtu
liability|Адказнасць|Отговорност|Одговорност|Odgovornost|Odgovornost|Odgovornost|Odpovědnost|Zodpovednosť
delivery|Дастаўка|Доставка|Испорука|Isporuka|Dostava|Dostava|Dodání|Dodanie
warranty|Гарантыя|Гаранция|Гаранција|Garancija|Jamstvo|Garancija|Záruka|Záruka
power of attorney|Даверанасць|Пълномощно|Пуномоћје|Punomoć|Punomoć|Pooblastilo|Plná moc|Plnomocenstvo
number|Нумар|Номер|Број|Broj|Broj|Številka|Číslo|Číslo
no.|№|№|Бр.|Br.|Br.|Št.|Č.|Č.
`],
  ['lt|lv|et|fi|sv|da|nb|is', `
seal|A. V.|Z. v.|Pitsat|Leima|Stämpel|Stempel|Stempel|Stimpill
stamp|Antspaudas|Zīmogs|Tempel|Leima|Stämpel|Stempel|Stempel|Stimpill
signature|Parašas|Paraksts|Allkiri|Allekirjoitus|Underskrift|Underskrift|Underskrift|Undirskrift
signatures|Parašai|Paraksti|Allkirjad|Allekirjoitukset|Underskrifter|Underskrifter|Underskrifter|Undirskriftir
signed|Pasirašyta|Parakstīts|Allkirjastatud|Allekirjoitettu|Undertecknat|Underskrevet|Signert|Undirritað
signed by|Pasirašė|Parakstīja|Allkirjastanud|Allekirjoittaja|Undertecknat av|Underskrevet af|Signert av|Undirritað af
printed name|Vardas ir pavardė spausdintinėmis raidėmis|Paraksta atšifrējums|Nimi trükitähtedega|Nimenselvennys|Namnförtydligande|Navn med blokbogstaver|Navn med blokkbokstaver|Nafn með prentstöfum
prepared by|Parengė|Sagatavoja|Koostanud|Laatinut|Upprättad av|Udarbejdet af|Utarbeidet av|Útbúið af
checked by|Patikrino|Pārbaudīja|Kontrollinud|Tarkastanut|Kontrollerad av|Kontrolleret af|Kontrollert av|Yfirfarið af
approved by|Patvirtino|Apstiprināja|Kinnitanud|Hyväksynyt|Godkänd av|Godkendt af|Godkjent av|Samþykkt af
received by|Priėmė|Saņēma|Vastu võtnud|Vastaanottanut|Mottagen av|Modtaget af|Mottatt av|Móttekið af
delivered by|Perdavė|Nodeva|Üle andnud|Luovuttanut|Levererad av|Leveret af|Levert av|Afhent af
date|Data|Datums|Kuupäev|Päivämäärä|Datum|Dato|Dato|Dagsetning
date of birth|Gimimo data|Dzimšanas datums|Sünniaeg|Syntymäaika|Födelsedatum|Fødselsdato|Fødselsdato|Fæðingardagur
place of birth|Gimimo vieta|Dzimšanas vieta|Sünnikoht|Syntymäpaikka|Födelseort|Fødested|Fødested|Fæðingarstaður
date of issue|Išdavimo data|Izdošanas datums|Väljaandmise kuupäev|Myöntämispäivä|Utfärdandedatum|Udstedelsesdato|Utstedelsesdato|Útgáfudagur
issued by|Išdavė|Izdevējs|Välja andnud|Myöntäjä|Utfärdad av|Udstedt af|Utstedt av|Gefið út af
valid until|Galioja iki|Derīgs līdz|Kehtiv kuni|Voimassa asti|Giltig till|Gyldig til|Gyldig til|Gildir til
full name|Vardas ir pavardė|Vārds, uzvārds|Täisnimi|Koko nimi|Fullständigt namn|Fulde navn|Fullt navn|Fullt nafn
surname, first name, middle name|Pavardė, vardas, antras vardas|Uzvārds, vārds, otrais vārds|Perekonnanimi, eesnimi, keskmine nimi|Sukunimi, etunimi, toinen nimi|Efternamn, förnamn, mellannamn|Efternavn, fornavn, mellemnavn|Etternavn, fornavn, mellomnavn|Eftirnafn, fornafn, millinafn
first name|Vardas|Vārds|Eesnimi|Etunimi|Förnamn|Fornavn|Fornavn|Fornafn
last name|Pavardė|Uzvārds|Perekonnanimi|Sukunimi|Efternamn|Efternavn|Etternavn|Eftirnafn
middle name|Antras vardas|Otrais vārds|Keskmine nimi|Toinen nimi|Mellannamn|Mellemnavn|Mellomnavn|Millinafn
address|Adresas|Adrese|Aadress|Osoite|Adress|Adresse|Adresse|Heimilisfang
registered address|Registracijos adresas|Juridiskā adrese|Registreeritud aadress|Rekisteröity osoite|Registrerad adress|Registreret adresse|Registrert adresse|Skráð heimilisfang
phone|Telefonas|Tālrunis|Telefon|Puhelin|Telefon|Telefon|Telefon|Sími
tel.|Tel.|Tālr.|Tel|Puh.|Tel.|Tlf.|Tlf.|Sími
mobile|Mobilusis telefonas|Mobilais tālrunis|Mobiil|Matkapuhelin|Mobil|Mobil|Mobil|Farsími
fax|Faksas|Fakss|Faks|Faksi|Fax|Fax|Faks|Fax
email|El. paštas|E-pasts|E-post|Sähköposti|E-post|E-mail|E-post|Netfang
website|Svetainė|Tīmekļa vietne|Veebileht|Verkkosivusto|Webbplats|Hjemmeside|Nettsted|Vefsíða
page|Puslapis|Lappuse|Lehekülg|Sivu|Sida|Side|Side|Síða
total|Iš viso|Kopā|Kokku|Yhteensä|Totalt|I alt|Totalt|Samtals
grand total|Bendra suma|Pavisam kopā|Kogusumma|Loppusumma|Totalsumma|Samlet beløb|Totalsum|Heildarupphæð
subtotal|Tarpinė suma|Starpsumma|Vahesumma|Välisumma|Delsumma|Subtotal|Delsum|Millisamtala
total due|Iš viso mokėti|Kopā apmaksai|Tasuda kokku|Maksettava yhteensä|Totalt att betala|I alt at betale|Totalt å betale|Samtals til greiðslu
balance due|Liko mokėti|Atlikusī summa|Tasumata jääk|Maksamatta|Kvar att betala|Restbeløb|Restbeløp|Eftirstöðvar
amount|Suma|Summa|Summa|Summa|Belopp|Beløb|Beløp|Upphæð
quantity|Kiekis|Daudzums|Kogus|Määrä|Antal|Antal|Antall|Magn
qty|Kiekis|Daudz.|Kogus|Määrä|Antal|Antal|Antall|Magn
price|Kaina|Cena|Hind|Hinta|Pris|Pris|Pris|Verð
unit price|Vieneto kaina|Vienības cena|Ühiku hind|Yksikköhinta|Pris per enhet|Enhedspris|Enhetspris|Einingarverð
unit|Mato vnt.|Mērvienība|Ühik|Yksikkö|Enhet|Enhed|Enhet|Eining
item|Pavadinimas|Nosaukums|Nimetus|Tuote|Artikel|Vare|Vare|Vara
description|Aprašymas|Apraksts|Kirjeldus|Kuvaus|Beskrivning|Beskrivelse|Beskrivelse|Lýsing
discount|Nuolaida|Atlaide|Allahindlus|Alennus|Rabatt|Rabat|Rabatt|Afsláttur
tax|Mokestis|Nodoklis|Maks|Vero|Skatt|Skat|Skatt|Skattur
vat|PVM|PVN|KM|ALV|=Moms|=Moms|=Mva.|VSK
invoice|Sąskaita faktūra|Rēķins|Arve|Lasku|Faktura|Faktura|Faktura|Reikningur
receipt|Kvitas|Kvīts|Kviitung|Kuitti|Kvitto|Kvittering|Kvittering|Kvittun
due date|Apmokėti iki|Apmaksas termiņš|Maksetähtaeg|Eräpäivä|Förfallodatum|Forfaldsdato|Forfallsdato|Gjalddagi
bill to|Mokėtojas|Maksātājs|Maksja|Laskutusosoite|Faktureras till|Faktureres til|Faktureres til|Greiðandi
ship to|Gavėjas|Saņēmējs|Saaja|Toimitusosoite|Levereras till|Leveres til|Leveres til|Viðtakandi
supplier|Tiekėjas|Piegādātājs|Tarnija|Toimittaja|Leverantör|Leverandør|Leverandør|Birgir
buyer|Pirkėjas|Pircējs|Ostja|Ostaja|Köpare|Køber|Kjøper|Kaupandi
seller|Pardavėjas|Pārdevējs|Müüja|Myyjä|Säljare|Sælger|Selger|Seljandi
customer|Užsakovas|Pasūtītājs|Tellija|Asiakas|Kund|Kunde|Kunde|Viðskiptavinur
client|Klientas|Klients|Klient|Asiakas|Klient|Klient|Klient|Viðskiptavinur
contractor|Vykdytojas|Izpildītājs|Töövõtja|Urakoitsija|Entreprenör|Entreprenør|Entreprenør|Verktaki
tenant|Nuomininkas|Nomnieks|Üürnik|Vuokralainen|Hyresgäst|Lejer|Leietaker|Leigutaki
landlord|Nuomotojas|Iznomātājs|Üürileandja|Vuokranantaja|Hyresvärd|Udlejer|Utleier|Leigusali
borrower|Paskolos gavėjas|Aizņēmējs|Laenuvõtja|Lainanottaja|Låntagare|Låntager|Låntaker|Lántaki
lender|Paskolos davėjas|Aizdevējs|Laenuandja|Lainanantaja|Långivare|Långiver|Långiver|Lánveitandi
employer|Darbdavys|Darba devējs|Tööandja|Työnantaja|Arbetsgivare|Arbejdsgiver|Arbeidsgiver|Vinnuveitandi
employee|Darbuotojas|Darbinieks|Töötaja|Työntekijä|Arbetstagare|Medarbejder|Arbeidstaker|Starfsmaður
party a|Šalis A|Puse A|Pool A|Osapuoli A|Part A|Part A|Part A|Aðili A
party b|Šalis B|Puse B|Pool B|Osapuoli B|Part B|Part B|Part B|Aðili B
director|Direktorius|Direktors|Direktor|Johtaja|Direktör|Direktør|Direktør|Framkvæmdastjóri
general director|Generalinis direktorius|Ģenerāldirektors|Peadirektor|Toimitusjohtaja|Verkställande direktör|Administrerende direktør|Administrerende direktør|Forstjóri
chief accountant|Vyriausiasis buhalteris|Galvenais grāmatvedis|Pearaamatupidaja|Pääkirjanpitäjä|Redovisningschef|Regnskabschef|Regnskapssjef|Aðalbókari
position|Pareigos|Amats|Ametikoht|Tehtävä|Befattning|Stilling|Stilling|Starfsheiti
department|Skyrius|Nodaļa|Osakond|Osasto|Avdelning|Afdeling|Avdeling|Deild
company|Įmonė|Uzņēmums|Ettevõte|Yritys|Företag|Virksomhed|Selskap|Fyrirtæki
contents|Turinys|Saturs|Sisukord|Sisällys|Innehåll|Indhold|Innhold|Efnisyfirlit
how to get there|Kaip atvykti|Kā nokļūt|Kuidas kohale jõuda|Saapumisohjeet|Hitta hit|Sådan finder du os|Slik finner du oss|Leiðarlýsing
chapter|Skyrius|Nodaļa|Peatükk|Luku|Kapitel|Kapitel|Kapittel|Kafli
section|Skirsnis|Sadaļa|Jaotis|Osio|Avsnitt|Afsnit|Avsnitt|Hluti
appendix|Priedas|Pielikums|Lisa|Liite|Bilaga|Bilag|Vedlegg|Viðauki
figure|Paveikslas|Attēls|Joonis|Kuva|Figur|Figur|Figur|Mynd
note|Pastaba|Piezīme|Märkus|Huomautus|Anmärkning|Bemærkning|Merknad|Athugasemd
notes|Pastabos|Piezīmes|Märkused|Huomautukset|Anmärkningar|Bemærkninger|Merknader|Athugasemdir
yes|Taip|Jā|Jah|Kyllä|Ja|Ja|Ja|Já
no|Ne|Nē|Ei|Ei|Nej|Nej|Nei|Nei
approved|Patvirtinta|Apstiprināts|Kinnitatud|Hyväksytty|Godkänt|Godkendt|Godkjent|Samþykkt
agreed|Suderinta|Saskaņots|Kokku lepitud|Sovittu|Överenskommet|Aftalt|Avtalt|Samþykkt
draft|Juodraštis|Melnraksts|Mustand|Luonnos|Utkast|Udkast|Utkast|Drög
sample|Pavyzdys|Paraugs|Näidis|Malli|Exempel|Eksempel|Eksempel|Sýnishorn
copy|Kopija|Kopija|Koopia|Kopio|Kopia|Kopi|Kopi|Afrit
original|Originalas|Oriģināls|Originaal|Alkuperäinen|Original|Original|Original|Frumrit
confidential|Konfidencialu|Konfidenciāli|Konfidentsiaalne|Luottamuksellinen|Konfidentiellt|Fortroligt|Konfidensielt|Trúnaðarmál
urgent|Skubu|Steidzami|Kiire|Kiireellinen|Brådskande|Haster|Haster|Áríðandi
paid|Apmokėta|Apmaksāts|Makstud|Maksettu|Betald|Betalt|Betalt|Greitt
to|Kam|Kam|Kellele|Vastaanottaja|Till|Til|Til|Til
from|Nuo|No|Kellelt|Lähettäjä|Från|Fra|Fra|Frá
subject|Tema|Temats|Teema|Aihe|Ämne|Emne|Emne|Efni
nationality|Pilietybė|Pilsonība|Kodakondsus|Kansalaisuus|Medborgarskap|Nationalitet|Statsborgerskap|Ríkisfang
sex|Lytis|Dzimums|Sugu|Sukupuoli|Kön|Køn|Kjønn|Kyn
male|Vyras|Vīrietis|Mees|Mies|Man|Mand|Mann|Karl
female|Moteris|Sieviete|Naine|Nainen|Kvinna|Kvinde|Kvinne|Kona
country|Šalis|Valsts|Riik|Maa|Land|Land|Land|Land
city|Miestas|Pilsēta|Linn|Kaupunki|Ort|By|By|Borg
street|Gatvė|Iela|Tänav|Katu|Gata|Gade|Gate|Gata
postcode|Pašto kodas|Pasta indekss|Postiindeks|Postinumero|Postnummer|Postnummer|Postnummer|Póstnúmer
passport|Pasas|Pase|Pass|Passi|Pass|Pas|Pass|Vegabréf
bank details|Banko rekvizitai|Bankas rekvizīti|Pangaandmed|Pankkitiedot|Bankuppgifter|Bankoplysninger|Bankopplysninger|Bankaupplýsingar
account number|Sąskaitos numeris|Konta numurs|Kontonumber|Tilinumero|Kontonummer|Kontonummer|Kontonummer|Reikningsnúmer
liability|Atsakomybė|Atbildība|Vastutus|Vastuu|Ansvar|Ansvar|Ansvar|Ábyrgð
delivery|Pristatymas|Piegāde|Kohaletoimetamine|Toimitus|Leverans|Levering|Levering|Afhending
warranty|Garantija|Garantija|Garantii|Takuu|Garanti|Garanti|Garanti|Ábyrgð
power of attorney|Įgaliojimas|Pilnvara|Volikiri|Valtakirja|Fullmakt|Fuldmagt|Fullmakt|Umboð
number|Numeris|Numurs|Number|Numero|Nummer|Nummer|Nummer|Númer
no.|Nr.|Nr.|Nr|Nro|Nr|Nr.|Nr.|Nr.
`],
  ['ca|gl|eu|sq|el|hu|az|af|ms|tl', `
seal|Segell|Selo|Zigilua|Vula|Σφραγίδα|P. H.|M.Y.|Seël|Cop|Selyo
stamp|Segell|Selo|Zigilua|Vula|Σφραγίδα|Bélyegző|Möhür|Stempel|Cop|Selyo
signature|Signatura|Sinatura|Sinadura|Nënshkrimi|Υπογραφή|Aláírás|İmza|Handtekening|Tandatangan|Lagda
signatures|Signatures|Sinaturas|Sinadurak|Nënshkrimet|Υπογραφές|Aláírások|İmzalar|Handtekeninge|Tandatangan|Mga lagda
signed|Signat|Asinado|Sinatuta|Nënshkruar|Υπογράφηκε|Aláírva|İmzalanıb|Geteken|Ditandatangani|Nilagdaan
signed by|Signat per|Asinado por|Sinatzailea|Nënshkruar nga|Υπογράφηκε από|Aláírta|İmzalayan|Geteken deur|Ditandatangani oleh|Nilagdaan ni
printed name|Nom en majúscules|Nome en maiúsculas|Izena letra larriz|Emri me shkronja shtypi|Ονοματεπώνυμο με κεφαλαία|Név nyomtatott betűkkel|Ad və soyad|Naam in drukskrif|Nama dalam huruf besar|Nakalimbag na pangalan
prepared by|Elaborat per|Elaborado por|Egilea|Përgatitur nga|Συντάχθηκε από|Készítette|Hazırlayan|Opgestel deur|Disediakan oleh|Inihanda ni
checked by|Revisat per|Revisado por|Egiaztatzailea|Kontrolluar nga|Ελέγχθηκε από|Ellenőrizte|Yoxlayan|Nagegaan deur|Disemak oleh|Sinuri ni
approved by|Aprovat per|Aprobado por|Onartzailea|Miratuar nga|Εγκρίθηκε από|Jóváhagyta|Təsdiq edən|Goedgekeur deur|Diluluskan oleh|Inaprubahan ni
received by|Rebut per|Recibido por|Hartzailea|Marrë nga|Παραλήφθηκε από|Átvette|Qəbul edən|Ontvang deur|Diterima oleh|Tinanggap ni
delivered by|Lliurat per|Entregado por|Emailea|Dorëzuar nga|Παραδόθηκε από|Átadta|Təhvil verən|Afgelewer deur|Dihantar oleh|Inihatid ni
date|Data|Data|Data|Data|Ημερομηνία|Dátum|Tarix|Datum|Tarikh|Petsa
date of birth|Data de naixement|Data de nacemento|Jaioteguna|Data e lindjes|Ημερομηνία γέννησης|Születési idő|Doğum tarixi|Geboortedatum|Tarikh lahir|Petsa ng kapanganakan
place of birth|Lloc de naixement|Lugar de nacemento|Jaioterria|Vendi i lindjes|Τόπος γέννησης|Születési hely|Doğum yeri|Geboorteplek|Tempat lahir|Lugar ng kapanganakan
date of issue|Data d’expedició|Data de expedición|Igorpen-data|Data e lëshimit|Ημερομηνία έκδοσης|Kiállítás dátuma|Verilmə tarixi|Datum van uitreiking|Tarikh dikeluarkan|Petsa ng pagkakaloob
issued by|Expedit per|Expedido por|Igorlea|Lëshuar nga|Εκδόθηκε από|Kiállította|Verən orqan|Uitgereik deur|Dikeluarkan oleh|Ipinagkaloob ng
valid until|Vàlid fins al|Válido ata|Iraungitze-data|E vlefshme deri më|Ισχύει έως|Érvényesség vége|Etibarlılıq müddəti|Geldig tot|Sah sehingga|May bisa hanggang
full name|Nom complet|Nome completo|Izen-abizenak|Emri i plotë|Ονοματεπώνυμο|Teljes név|Tam adı|Volle naam|Nama penuh|Buong pangalan
surname, first name, middle name|Cognoms i nom|Apelidos e nome|Abizenak eta izena|Mbiemri, emri, emri i mesëm|Επώνυμο, όνομα, μεσαίο όνομα|Vezetéknév, keresztnév, második keresztnév|Soyadı, adı, atasının adı|Van, voornaam, middelnaam|Nama keluarga, nama pertama, nama tengah|Apelyido, pangalan, gitnang pangalan
first name|Nom|Nome|Izena|Emri|Όνομα|Keresztnév|Adı|Voornaam|Nama pertama|Pangalan
last name|Cognoms|Apelidos|Abizena|Mbiemri|Επώνυμο|Vezetéknév|Soyadı|Van|Nama keluarga|Apelyido
middle name|Segon nom|Segundo nome|Bigarren izena|Emri i mesëm|Μεσαίο όνομα|Második keresztnév|Atasının adı|Middelnaam|Nama tengah|Gitnang pangalan
address|Adreça|Enderezo|Helbidea|Adresa|Διεύθυνση|Cím|Ünvan|Adres|Alamat|Address
registered address|Domicili social|Domicilio social|Egoitza soziala|Adresa e regjistruar|Έδρα|Székhely|Qeydiyyat ünvanı|Geregistreerde adres|Alamat berdaftar|Rehistradong address
phone|Telèfon|Teléfono|Telefonoa|Telefoni|Τηλέφωνο|Telefon|Telefon|Telefoon|Telefon|Telepono
tel.|Tel.|Tel.|Tel.|Tel.|Τηλ.|Tel.|Tel.|Tel.|Tel.|Tel.
mobile|Mòbil|Móbil|Mugikorra|Celulari|Κινητό|Mobil|Mobil|Selfoon|Telefon bimbit|Mobile
fax|Fax|Fax|Faxa|Faksi|Φαξ|Fax|Faks|Faks|Faks|Fax
email|Correu electrònic|Correo electrónico|Helbide elektronikoa|E-mail|Email|E-mail|E-poçt|E-pos|E-mel|Email
website|Lloc web|Sitio web|Webgunea|Faqja e internetit|Ιστότοπος|Weboldal|Veb-sayt|Webwerf|Laman web|Website
page|Pàgina|Páxina|Orrialdea|Faqja|Σελίδα|Oldal|Səhifə|Bladsy|Halaman|Pahina
total|Total|Total|Guztira|Totali|Σύνολο|Összesen|Cəmi|Totaal|Jumlah|Kabuuan
grand total|Total general|Total xeral|Guztizko orokorra|Totali i përgjithshëm|Γενικό σύνολο|Végösszeg|Yekun|Groottotaal|Jumlah besar|Pangkalahatang kabuuan
subtotal|Subtotal|Subtotal|Guztizko partziala|Nëntotali|Μερικό σύνολο|Részösszeg|Ara cəm|Subtotaal|Jumlah kecil|Subtotal
total due|Total a pagar|Total a pagar|Guztira ordaintzeko|Totali për t’u paguar|Πληρωτέο σύνολο|Fizetendő összesen|Ödəniləcək məbləğ|Totaal betaalbaar|Jumlah perlu dibayar|Kabuuang babayaran
balance due|Saldo pendent|Saldo pendente|Ordaintzeke|Shuma e mbetur|Υπόλοιπο πληρωμής|Fennmaradó összeg|Qalıq məbləğ|Uitstaande saldo|Baki perlu dibayar|Natitirang babayaran
amount|Import|Importe|Zenbatekoa|Shuma|Ποσό|Összeg|Məbləğ|Bedrag|Amaun|Halaga
quantity|Quantitat|Cantidade|Kantitatea|Sasia|Ποσότητα|Mennyiség|Miqdar|Hoeveelheid|Kuantiti|Dami
qty|Quant.|Cant.|Kant.|Sasia|Ποσ.|Menny.|Miqdar|Hoev.|Kuantiti|Dami
price|Preu|Prezo|Prezioa|Çmimi|Τιμή|Ár|Qiymət|Prys|Harga|Presyo
unit price|Preu unitari|Prezo unitario|Unitateko prezioa|Çmimi për njësi|Τιμή μονάδας|Egységár|Vahidin qiyməti|Eenheidsprys|Harga seunit|Presyo bawat yunit
unit|Unitat|Unidade|Unitatea|Njësia|Μονάδα|Egység|Ölçü vahidi|Eenheid|Unit|Yunit
item|Article|Artigo|Artikulua|Artikulli|Είδος|Megnevezés|Malın adı|Item|Item|Item
description|Descripció|Descrición|Deskribapena|Përshkrimi|Περιγραφή|Leírás|Təsvir|Beskrywing|Keterangan|Paglalarawan
discount|Descompte|Desconto|Deskontua|Zbritja|Έκπτωση|Kedvezmény|Endirim|Afslag|Diskaun|Diskwento
tax|Impost|Imposto|Zerga|Tatimi|Φόρος|Adó|Vergi|Belasting|Cukai|Buwis
vat|IVA|IVE|BEZ|TVSH|ΦΠΑ|ÁFA|ƏDV|BTW|VAT|VAT
invoice|Factura|Factura|Faktura|Fatura|Τιμολόγιο|Számla|Hesab-faktura|Faktuur|Invois|Invoice
receipt|Rebut|Recibo|Ordainagiria|Dëftesa|Απόδειξη|Nyugta|Qəbz|Kwitansie|Resit|Resibo
due date|Data de venciment|Data de vencemento|Ordaintzeko epea|Afati i pagesës|Προθεσμία πληρωμής|Fizetési határidő|Son ödəniş tarixi|Vervaldatum|Tarikh akhir bayaran|Takdang petsa
bill to|Facturar a|Facturar a|Ordaintzailea|Paguesi|Χρέωση σε|Számlázási cím|Ödəyici|Faktureer aan|Bil kepada|Sisingilin
ship to|Enviar a|Enviar a|Bidalketa-helbidea|Marrësi|Αποστολή σε|Szállítási cím|Çatdırılma ünvanı|Stuur aan|Hantar kepada|Padadalhan
supplier|Proveïdor|Provedor|Hornitzailea|Furnizuesi|Προμηθευτής|Szállító|Təchizatçı|Verskaffer|Pembekal|Supplier
buyer|Comprador|Comprador|Eroslea|Blerësi|Αγοραστής|Vevő|Alıcı|Koper|Pembeli|Mamimili
seller|Venedor|Vendedor|Saltzailea|Shitësi|Πωλητής|Eladó|Satıcı|Verkoper|Penjual|Nagbebenta
customer|Client|Cliente|Bezeroa|Klienti|Πελάτης|Megrendelő|Sifarişçi|Kliënt|Pelanggan|Customer
client|Client|Cliente|Bezeroa|Klienti|Πελάτης|Ügyfél|Müştəri|Kliënt|Pelanggan|Kliyente
contractor|Contractista|Contratista|Kontratista|Kontraktori|Ανάδοχος|Vállalkozó|İcraçı|Kontrakteur|Kontraktor|Kontratista
tenant|Arrendatari|Arrendatario|Maizterra|Qiramarrësi|Μισθωτής|Bérlő|İcarəçi|Huurder|Penyewa|Nangungupahan
landlord|Arrendador|Arrendador|Errentatzailea|Qiradhënësi|Εκμισθωτής|Bérbeadó|İcarəyə verən|Verhuurder|Tuan rumah|Nagpapaupa
borrower|Prestatari|Prestatario|Mailegu-hartzailea|Huamarrësi|Δανειολήπτης|Kölcsönvevő|Borcalan|Leningnemer|Peminjam|Nanghihiram
lender|Prestador|Prestamista|Mailegu-emailea|Huadhënësi|Δανειστής|Kölcsönadó|Borcverən|Leninggewer|Pemberi pinjaman|Nagpapahiram
employer|Ocupador|Empregador|Enplegatzailea|Punëdhënësi|Εργοδότης|Munkáltató|İşəgötürən|Werkgewer|Majikan|Employer
employee|Empleat|Empregado|Langilea|Punonjësi|Εργαζόμενος|Munkavállaló|İşçi|Werknemer|Pekerja|Empleyado
party a|Part A|Parte A|A alderdia|Pala A|Μέρος Α|A fél|A tərəfi|Party A|Pihak A|Partido A
party b|Part B|Parte B|B alderdia|Pala B|Μέρος Β|B fél|B tərəfi|Party B|Pihak B|Partido B
director|Director|Director|Zuzendaria|Drejtori|Διευθυντής|Igazgató|Direktor|Direkteur|Pengarah|Direktor
general director|Director general|Director xeral|Zuzendari nagusia|Drejtori i përgjithshëm|Γενικός διευθυντής|Vezérigazgató|Baş direktor|Algemene direkteur|Ketua pengarah|Pangkalahatang direktor
chief accountant|Cap de comptabilitat|Xefe de contabilidade|Kontabilitate-burua|Kryekontabilisti|Προϊστάμενος λογιστηρίου|Főkönyvelő|Baş mühasib|Hoofrekenmeester|Ketua akauntan|Punong accountant
position|Càrrec|Cargo|Kargua|Pozicioni|Θέση|Beosztás|Vəzifə|Posisie|Jawatan|Posisyon
department|Departament|Departamento|Saila|Departamenti|Τμήμα|Osztály|Şöbə|Departement|Jabatan|Departamento
company|Empresa|Empresa|Enpresa|Kompania|Εταιρεία|Cég|Şirkət|Maatskappy|Syarikat|Kumpanya
contents|Índex|Índice|Aurkibidea|Përmbajtja|Περιεχόμενα|Tartalom|Mündəricat|Inhoud|Kandungan|Nilalaman
how to get there|Com arribar-hi|Como chegar|Nola iritsi|Si të vini|Πώς θα έρθετε|Megközelítés|Necə gəlmək olar|Hoe om daar te kom|Cara ke sini|Paano pumunta
chapter|Capítol|Capítulo|Kapitulua|Kapitulli|Κεφάλαιο|Fejezet|Fəsil|Hoofstuk|Bab|Kabanata
section|Secció|Sección|Atala|Seksioni|Ενότητα|Szakasz|Bölmə|Afdeling|Bahagian|Seksyon
appendix|Annex|Anexo|Eranskina|Shtojca|Παράρτημα|Melléklet|Əlavə|Bylae|Lampiran|Apendiks
figure|Figura|Figura|Irudia|Figura|Σχήμα|Ábra|Şəkil|Figuur|Rajah|Larawan
note|Nota|Nota|Oharra|Shënim|Σημείωση|Megjegyzés|Qeyd|Nota|Nota|Tala
notes|Notes|Notas|Oharrak|Shënime|Σημειώσεις|Megjegyzések|Qeydlər|Notas|Nota|Mga tala
yes|Sí|Si|Bai|Po|Ναι|Igen|Bəli|Ja|Ya|Oo
no|No|Non|Ez|Jo|Όχι|Nem|Xeyr|Nee|Tidak|Hindi
approved|Aprovat|Aprobado|Onartuta|Miratuar|Εγκρίθηκε|Jóváhagyva|Təsdiq edilib|Goedgekeur|Diluluskan|Naaprubahan
agreed|Acordat|Acordado|Ados|Dakord|Συμφωνήθηκε|Egyeztetve|Razılaşdırılıb|Ooreengekom|Dipersetujui|Napagkasunduan
draft|Esborrany|Borrador|Zirriborroa|Draft|Προσχέδιο|Tervezet|Qaralama|Konsep|Draf|Burador
sample|Mostra|Mostra|Lagina|Mostër|Δείγμα|Minta|Nümunə|Voorbeeld|Contoh|Halimbawa
copy|Còpia|Copia|Kopia|Kopje|Αντίγραφο|Másolat|Surət|Afskrif|Salinan|Kopya
original|Original|Orixinal|Jatorrizkoa|Origjinal|Πρωτότυπο|Eredeti|Orijinal|Oorspronklik|Asal|Orihinal
confidential|Confidencial|Confidencial|Konfidentziala|Konfidenciale|Εμπιστευτικό|Bizalmas|Məxfi|Vertroulik|Sulit|Kumpidensiyal
urgent|Urgent|Urxente|Presazkoa|Urgjente|Επείγον|Sürgős|Təcili|Dringend|Segera|Apurahan
paid|Pagat|Pagado|Ordainduta|Paguar|Πληρώθηκε|Fizetve|Ödənilib|Betaal|Telah dibayar|Bayad na
to|Per a|Para|Nori|Për|Προς|Címzett|Kimə|Aan|Kepada|Para sa
from|De|De|Nork|Nga|Από|Feladó|Kimdən|Van|Daripada|Mula sa
subject|Assumpte|Asunto|Gaia|Lënda|Θέμα|Tárgy|Mövzu|Onderwerp|Perkara|Paksa
nationality|Nacionalitat|Nacionalidade|Nazionalitatea|Shtetësia|Υπηκοότητα|Állampolgárság|Vətəndaşlığı|Nasionaliteit|Kewarganegaraan|Pagkamamamayan
sex|Sexe|Sexo|Sexua|Gjinia|Φύλο|Nem|Cinsi|Geslag|Jantina|Kasarian
male|Masculí|Masculino|Gizona|Mashkull|Άνδρας|Férfi|Kişi|Manlik|Lelaki|Lalaki
female|Femení|Feminino|Emakumea|Femër|Γυναίκα|Nő|Qadın|Vroulik|Perempuan|Babae
country|País|País|Herrialdea|Shteti|Χώρα|Ország|Ölkə|Land|Negara|Bansa
city|Ciutat|Cidade|Hiria|Qyteti|Πόλη|Város|Şəhər|Stad|Bandar|Lungsod
street|Carrer|Rúa|Kalea|Rruga|Οδός|Utca|Küçə|Straat|Jalan|Kalye
postcode|Codi postal|Código postal|Posta-kodea|Kodi postar|Ταχυδρομικός κώδικας|Irányítószám|Poçt indeksi|Poskode|Poskod|Postal code
passport|Passaport|Pasaporte|Pasaportea|Pasaporta|Διαβατήριο|Útlevél|Pasport|Paspoort|Pasport|Pasaporte
bank details|Dades bancàries|Datos bancarios|Banku-datuak|Të dhënat bankare|Τραπεζικά στοιχεία|Banki adatok|Bank rekvizitləri|Bankbesonderhede|Butiran bank|Detalye ng bangko
account number|Número de compte|Número de conta|Kontu-zenbakia|Numri i llogarisë|Αριθμός λογαριασμού|Számlaszám|Hesab nömrəsi|Rekeningnommer|Nombor akaun|Numero ng account
liability|Responsabilitat|Responsabilidade|Erantzukizuna|Përgjegjësia|Ευθύνη|Felelősség|Məsuliyyət|Aanspreeklikheid|Liabiliti|Pananagutan
delivery|Lliurament|Entrega|Entrega|Dorëzimi|Παράδοση|Szállítás|Çatdırılma|Aflewering|Penghantaran|Paghahatid
warranty|Garantia|Garantía|Bermea|Garancia|Εγγύηση|Garancia|Zəmanət|Waarborg|Jaminan|Garantiya
power of attorney|Poder|Poder|Ahalordea|Prokura|Πληρεξούσιο|Meghatalmazás|Etibarnamə|Volmag|Surat kuasa|Special power of attorney
number|Número|Número|Zenbakia|Numri|Αριθμός|Szám|Nömrə|Nommer|Nombor|Numero
no.|Núm.|N.º|Zk.|Nr.|Αριθ.|Sz.|№|Nr.|No.|Blg.
`],
];

const rows = (table: string) => table.trim().split('\n').map((row) => row.split('|'));
const cells = (columns: string[], list: string[]) => Object.fromEntries(list.map((x, i) => [columns[i], x]).filter(([, x]) => x));
const more = MORE.map(([columns, table]) => new Map(rows(table).map(([en, ...list]) => [en, cells(columns.split('|'), list)])));

export const LABELS = rows(TABLE).map(([names, ...list]) => {
  const en = names.split('/');
  return { en, to: Object.assign(cells(COLUMNS, list), ...more.map((m) => m.get(en[0]))) as Record<string, string> };
});
