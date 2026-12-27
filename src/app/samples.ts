import type { Lang } from '@/i18n';

/** Образец договора: попробовать инструменты, не доставая свои документы. Имена и адреса придуманы. */
export const SAMPLES: Record<Lang, { title: string; html: string }> = {
  ru: { title: /* ru */ 'Договор поставки № 18', html: /* ru */ `
<h1 class="center">Договор поставки № 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">г. Тверь</td><td style="border:0;padding:0;text-align:right">24 декабря 2026 г.</td></tr></table>
<p style="text-align:justify">ООО «Мастерская „Лист“», именуемое в дальнейшем «Поставщик», в лице директора Петровой Анны Сергеевны, действующей на основании Устава, с одной стороны, и ИП Орлов Михаил Юрьевич, именуемый в дальнейшем «Покупатель», с другой стороны, заключили настоящий Договор о нижеследующем.</p>
<h2>1. Предмет договора</h2>
<p style="text-align:justify">1.1. Поставщик обязуется передать в собственность Покупателя бумагу и расходные материалы, а Покупатель обязуется принять товар и оплатить его в порядке, установленном Договором.</p>
<p style="text-align:justify">1.2. Наименование, количество и цена товара указаны в таблице.</p>
<table><tr><th>Наименование</th><th>Количество</th><th>Цена, ₽</th><th>Сумма, ₽</th></tr><tr><td>Бумага А4, 80 г/м²</td><td>120 пачек</td><td>390,00</td><td>46 800,00</td></tr><tr><td>Картон для обложек</td><td>40 листов</td><td>52,50</td><td>2 100,00</td></tr><tr><td>Краска штемпельная синяя</td><td>6 флаконов</td><td>310,00</td><td>1 860,00</td></tr><tr><th>Итого</th><th></th><th></th><th>50 760,00</th></tr></table>
<h2>2. Сроки и порядок поставки</h2>
<p style="text-align:justify">2.1. Поставка осуществляется в течение десяти рабочих дней после получения предоплаты в размере 30% от суммы Договора.</p>
<p style="text-align:justify">2.2. Товар доставляется по адресу: г. Тверь, ул. Примерная, д. 5. Контактный телефон: +7 900 000-00-00, почта: sklad@example.com.</p>
<h2>3. Ответственность сторон</h2>
<p style="text-align:justify">3.1. За нарушение сроков поставки Поставщик уплачивает пеню в размере 0,1% от стоимости не поставленного в срок товара за каждый день просрочки.</p>
<p style="text-align:justify">3.2. Стороны освобождаются от ответственности, если неисполнение обязательств вызвано обстоятельствами непреодолимой силы.</p>
<h2>4. Заключительные положения</h2>
<p style="text-align:justify">4.1. Договор вступает в силу с момента подписания и действует до полного исполнения обязательств. Споры решаются путём переговоров, а при недостижении согласия передаются в суд.</p>
<p style="text-align:justify">4.2. Договор составлен в двух экземплярах, имеющих одинаковую юридическую силу, по одному для каждой из сторон.</p>
<h2>5. Подписи сторон</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Поставщик</b><br>ООО «Мастерская „Лист“»<br>ИНН 0000000000<br><br><br>______________ / А. С. Петрова<br><br>М.П.</td><td style="border:0;padding:0"><b>Покупатель</b><br>ИП Орлов М. Ю.<br>ИНН 000000000000<br><br><br>______________ / М. Ю. Орлов<br><br>М.П.</td></tr></table>` },
  en: { title: 'Supply Agreement No. 18', html: `
<h1 class="center">Supply Agreement No. 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Bristol</td><td style="border:0;padding:0;text-align:right">24 December 2026</td></tr></table>
<p style="text-align:justify">Linden Paper Workshop Ltd, represented by its director Grace Linden (the “Supplier”), and Thomas Reed, trading as Reed Bindery (the “Buyer”), have agreed as follows.</p>
<h2>1. Subject of the agreement</h2>
<p style="text-align:justify">1.1. The Supplier will deliver paper and consumables to the Buyer, and the Buyer will accept the goods and pay for them as set out in this Agreement.</p>
<p style="text-align:justify">1.2. The goods, quantities and prices are listed in the table.</p>
<table><tr><th>Item</th><th>Quantity</th><th>Price, $</th><th>Amount, $</th></tr><tr><td>A4 paper, 80 g/m²</td><td>120 reams</td><td>4.90</td><td>588.00</td></tr><tr><td>Cover board</td><td>40 sheets</td><td>1.25</td><td>50.00</td></tr><tr><td>Blue stamp ink</td><td>6 bottles</td><td>7.50</td><td>45.00</td></tr><tr><th>Total</th><th></th><th></th><th>683.00</th></tr></table>
<h2>2. Delivery</h2>
<p style="text-align:justify">2.1. The goods are delivered within ten working days after the Supplier receives a deposit of 30% of the total amount.</p>
<p style="text-align:justify">2.2. Delivery address: 5 Sample Street, Bristol. Phone: +44 20 7946 0000, email: stock@example.com.</p>
<h2>3. Liability</h2>
<p style="text-align:justify">3.1. For late delivery the Supplier pays a penalty of 0.1% of the value of the undelivered goods for each day of delay.</p>
<p style="text-align:justify">3.2. Neither party is liable for a failure to perform caused by circumstances beyond its reasonable control.</p>
<h2>4. Final provisions</h2>
<p style="text-align:justify">4.1. This Agreement takes effect on the date of signature and remains in force until both parties have met their obligations. Disputes are settled by negotiation and, if no agreement is reached, by the courts.</p>
<p style="text-align:justify">4.2. This Agreement is made in two copies of equal legal force, one for each party.</p>
<h2>5. Signatures</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Supplier</b><br>Linden Paper Workshop Ltd<br>Company No. 00000000<br><br><br>______________ / Grace Linden<br><br>Seal</td><td style="border:0;padding:0"><b>Buyer</b><br>Thomas Reed, Reed Bindery<br>Company No. 00000000<br><br><br>______________ / Thomas Reed<br><br>Seal</td></tr></table>` },
  es: { title: 'Contrato de suministro n.º 18', html: `
<h1 class="center">Contrato de suministro n.º 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Zaragoza</td><td style="border:0;padding:0;text-align:right">24 de diciembre de 2026</td></tr></table>
<p style="text-align:justify">Taller de Papel Tilo, S.\u00a0L., representado por su directora, Clara Robles (en adelante, el “Proveedor”), y Hugo Prieto, titular de Encuadernaciones Prieto (en adelante, el “Comprador”), acuerdan lo siguiente.</p>
<h2>1. Objeto del contrato</h2>
<p style="text-align:justify">1.1. El Proveedor entregará papel y consumibles al Comprador, y el Comprador aceptará la mercancía y la pagará en las condiciones de este Contrato.</p>
<p style="text-align:justify">1.2. La mercancía, las cantidades y los precios figuran en la tabla.</p>
<table><tr><th>Artículo</th><th>Cantidad</th><th>Precio, €</th><th>Importe, €</th></tr><tr><td>Papel A4, 80 g/m²</td><td>120 resmas</td><td>4,90</td><td>588,00</td></tr><tr><td>Cartón para tapas</td><td>40 hojas</td><td>1,25</td><td>50,00</td></tr><tr><td>Tinta azul para sellos</td><td>6 frascos</td><td>7,50</td><td>45,00</td></tr><tr><th>Total</th><th></th><th></th><th>683,00</th></tr></table>
<h2>2. Entrega</h2>
<p style="text-align:justify">2.1. La mercancía se entregará en un plazo de diez días hábiles desde que el Proveedor reciba un anticipo del 30\u00a0% del importe total.</p>
<p style="text-align:justify">2.2. Dirección de entrega: Calle del Ejemplo, 5, Zaragoza. Teléfono: +34 000 000 000, correo: almacen@example.com.</p>
<h2>3. Responsabilidad</h2>
<p style="text-align:justify">3.1. Por cada día de retraso, el Proveedor pagará una penalización del 0,1\u00a0% del valor de la mercancía no entregada a tiempo.</p>
<p style="text-align:justify">3.2. Ninguna de las partes responderá del incumplimiento que se deba a causas de fuerza mayor.</p>
<h2>4. Disposiciones finales</h2>
<p style="text-align:justify">4.1. Este Contrato entra en vigor el día de su firma y seguirá vigente hasta que ambas partes hayan cumplido sus obligaciones. Las controversias se resolverán mediante negociación y, a falta de acuerdo, ante los tribunales.</p>
<p style="text-align:justify">4.2. Este Contrato se firma en dos ejemplares de igual valor, uno para cada parte.</p>
<h2>5. Firmas</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Proveedor</b><br>Taller de Papel Tilo, S.\u00a0L.<br>NIF B00000000<br><br><br>______________ / Clara Robles<br><br>Sello</td><td style="border:0;padding:0"><b>Comprador</b><br>Hugo Prieto, Encuadernaciones Prieto<br>NIF 00000000T<br><br><br>______________ / Hugo Prieto<br><br>Sello</td></tr></table>` },
  de: { title: 'Liefervertrag Nr. 18', html: `
<h1 class="center">Liefervertrag Nr. 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Berlin</td><td style="border:0;padding:0;text-align:right">24. Dezember 2026</td></tr></table>
<p style="text-align:justify">Die Papierwerkstatt Linden GmbH, vertreten durch ihre Geschäftsführerin Greta Linden (nachfolgend „Lieferant“), und Thomas Richter, Inhaber der Buchbinderei Richter (nachfolgend „Käufer“), vereinbaren Folgendes.</p>
<h2>1. Vertragsgegenstand</h2>
<p style="text-align:justify">1.1. Der Lieferant liefert dem Käufer Papier und Verbrauchsmaterial. Der Käufer nimmt die Ware ab und bezahlt sie nach den Bestimmungen dieses Vertrags.</p>
<p style="text-align:justify">1.2. Ware, Mengen und Preise stehen in der Tabelle.</p>
<table><tr><th>Artikel</th><th>Menge</th><th>Preis, €</th><th>Betrag, €</th></tr><tr><td>A4-Papier, 80 g/m²</td><td>120 Pakete</td><td>4,90</td><td>588,00</td></tr><tr><td>Karton für Umschläge</td><td>40 Bogen</td><td>1,25</td><td>50,00</td></tr><tr><td>Blaue Stempelfarbe</td><td>6 Flaschen</td><td>7,50</td><td>45,00</td></tr><tr><th>Summe</th><th></th><th></th><th>683,00</th></tr></table>
<h2>2. Lieferung</h2>
<p style="text-align:justify">2.1. Die Ware wird innerhalb von zehn Werktagen geliefert, nachdem der Lieferant eine Anzahlung von 30\u00a0% des Gesamtbetrags erhalten hat.</p>
<p style="text-align:justify">2.2. Lieferanschrift: Musterstraße 5, Berlin. Telefon: +49 30 23125 000, E-Mail: lager@example.com.</p>
<h2>3. Haftung</h2>
<p style="text-align:justify">3.1. Bei verspäteter Lieferung zahlt der Lieferant für jeden Tag der Verspätung eine Vertragsstrafe von 0,1\u00a0% des Werts der nicht gelieferten Ware.</p>
<p style="text-align:justify">3.2. Keine Partei haftet für eine Nichterfüllung, die auf höherer Gewalt beruht.</p>
<h2>4. Schlussbestimmungen</h2>
<p style="text-align:justify">4.1. Dieser Vertrag tritt mit der Unterzeichnung in Kraft und gilt, bis beide Parteien ihre Pflichten erfüllt haben. Streitigkeiten werden durch Verhandlungen beigelegt und, falls keine Einigung gelingt, vor Gericht entschieden.</p>
<p style="text-align:justify">4.2. Dieser Vertrag wird in zwei gleichlautenden Ausfertigungen erstellt, eine für jede Partei.</p>
<h2>5. Unterschriften</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Lieferant</b><br>Papierwerkstatt Linden GmbH<br>HRB 00000<br><br><br>______________ / Greta Linden<br><br>Stempel</td><td style="border:0;padding:0"><b>Käufer</b><br>Thomas Richter, Buchbinderei Richter<br>USt-IdNr. DE000000000<br><br><br>______________ / Thomas Richter<br><br>Stempel</td></tr></table>` },
  fr: { title: 'Contrat de fourniture n° 18', html: `
<h1 class="center">Contrat de fourniture n° 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Nantes</td><td style="border:0;padding:0;text-align:right">24 décembre 2026</td></tr></table>
<p style="text-align:justify">La société Atelier du Tilleul SARL, représentée par sa gérante Claire Morel (ci-après le «\u00a0Fournisseur\u00a0»), et Thomas Girard, exerçant sous le nom de Reliure Girard (ci-après l’«\u00a0Acheteur\u00a0»), conviennent de ce qui suit.</p>
<h2>1. Objet du contrat</h2>
<p style="text-align:justify">1.1. Le Fournisseur livre à l’Acheteur du papier et des consommables. L’Acheteur accepte les marchandises et les paie aux conditions du présent Contrat.</p>
<p style="text-align:justify">1.2. Les marchandises, les quantités et les prix figurent dans le tableau.</p>
<table><tr><th>Article</th><th>Quantité</th><th>Prix, €</th><th>Montant, €</th></tr><tr><td>Papier A4, 80 g/m²</td><td>120 ramettes</td><td>4,90</td><td>588,00</td></tr><tr><td>Carton de couverture</td><td>40 feuilles</td><td>1,25</td><td>50,00</td></tr><tr><td>Encre bleue pour tampon</td><td>6 flacons</td><td>7,50</td><td>45,00</td></tr><tr><th>Total</th><th></th><th></th><th>683,00</th></tr></table>
<h2>2. Livraison</h2>
<p style="text-align:justify">2.1. Les marchandises sont livrées dans un délai de dix jours ouvrés après que le Fournisseur a reçu un acompte de 30\u00a0% du montant total.</p>
<p style="text-align:justify">2.2. Adresse de livraison\u00a0: 5 rue de l’Exemple, Nantes. Téléphone\u00a0: +33 2 61 91 00 00, e-mail\u00a0: stock@example.com.</p>
<h2>3. Responsabilité</h2>
<p style="text-align:justify">3.1. En cas de retard, le Fournisseur verse, pour chaque jour, une pénalité de 0,1\u00a0% de la valeur des marchandises non livrées.</p>
<p style="text-align:justify">3.2. Aucune des parties n’est responsable d’une inexécution due à un cas de force majeure.</p>
<h2>4. Dispositions finales</h2>
<p style="text-align:justify">4.1. Le présent Contrat prend effet à la date de sa signature et reste en vigueur jusqu’à ce que les deux parties aient rempli leurs obligations. Les litiges sont réglés par la négociation et, à défaut d’accord, par les tribunaux.</p>
<p style="text-align:justify">4.2. Le présent Contrat est établi en deux exemplaires de même valeur, un pour chaque partie.</p>
<h2>5. Signatures</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Fournisseur</b><br>Atelier du Tilleul SARL<br>SIREN 000 000 000<br><br><br>______________ / Claire Morel<br><br>Cachet</td><td style="border:0;padding:0"><b>Acheteur</b><br>Thomas Girard, Reliure Girard<br>SIREN 000 000 000<br><br><br>______________ / Thomas Girard<br><br>Cachet</td></tr></table>` },
  pt: { title: 'Contrato de fornecimento nº 18', html: `
<h1 class="center">Contrato de fornecimento nº 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Curitiba</td><td style="border:0;padding:0;text-align:right">24 de dezembro de 2026</td></tr></table>
<p style="text-align:justify">Oficina de Papel Tília Ltda., representada por sua diretora Clara Duarte (doravante “Fornecedor”), e Tomás Ribeiro, titular da Encadernação Ribeiro (doravante “Comprador”), acordam o seguinte.</p>
<h2>1. Objeto do contrato</h2>
<p style="text-align:justify">1.1. O Fornecedor entregará papel e materiais de consumo ao Comprador, e o Comprador aceitará as mercadorias e pagará por elas nas condições deste Contrato.</p>
<p style="text-align:justify">1.2. As mercadorias, as quantidades e os preços constam na tabela.</p>
<table><tr><th>Item</th><th>Quantidade</th><th>Preço, R$</th><th>Valor, R$</th></tr><tr><td>Papel A4, 80 g/m²</td><td>120 resmas</td><td>27,90</td><td>3.348,00</td></tr><tr><td>Papelão para capas</td><td>40 folhas</td><td>3,50</td><td>140,00</td></tr><tr><td>Tinta azul para carimbo</td><td>6 frascos</td><td>18,90</td><td>113,40</td></tr><tr><th>Total</th><th></th><th></th><th>3.601,40</th></tr></table>
<h2>2. Entrega</h2>
<p style="text-align:justify">2.1. As mercadorias serão entregues em até dez dias úteis depois que o Fornecedor receber um sinal de 30% do valor total.</p>
<p style="text-align:justify">2.2. Endereço de entrega: Rua do Exemplo, 5, Curitiba. Telefone: +55 41 0000-0000, e-mail: estoque@example.com.</p>
<h2>3. Responsabilidade</h2>
<p style="text-align:justify">3.1. Em caso de atraso, o Fornecedor pagará, por dia, multa de 0,1% do valor das mercadorias não entregues.</p>
<p style="text-align:justify">3.2. Nenhuma das partes responde pelo descumprimento causado por motivo de força maior.</p>
<h2>4. Disposições finais</h2>
<p style="text-align:justify">4.1. Este Contrato entra em vigor na data da assinatura e vale até que ambas as partes tenham cumprido suas obrigações. As controvérsias serão resolvidas por negociação e, se não houver acordo, pela Justiça.</p>
<p style="text-align:justify">4.2. Este Contrato é assinado em duas vias de igual valor, uma para cada parte.</p>
<h2>5. Assinaturas</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Fornecedor</b><br>Oficina de Papel Tília Ltda.<br>CNPJ 00.000.000/0000-00<br><br><br>______________ / Clara Duarte<br><br>Carimbo</td><td style="border:0;padding:0"><b>Comprador</b><br>Tomás Ribeiro, Encadernação Ribeiro<br>CNPJ 00.000.000/0000-00<br><br><br>______________ / Tomás Ribeiro<br><br>Carimbo</td></tr></table>` },
};
