using System;
using System.Collections.Generic;
using System.Globalization;

namespace Listo.Setup
{
    /// <summary>Всё, что говорит окно. Переводы стоят рядом, чтобы менялись вместе: за этим следит tests/unit/speech.test.ts</summary>
    sealed class Words
    {
        /// <summary>Языки в том же порядке, что в меню программы: src/i18n/index.ts</summary>
        public static readonly string[,] Names = { { "en", "English" }, { "de", "Deutsch" }, { "es", "Español" }, { "fr", "Français" }, { "pt", "Português" }, { "ru", "Русский" } };
        /// <summary>Рядом с этими языками Listo понятнее не на английском: то же самое в desktop/words.mjs</summary>
        static readonly string[,] Near = { { "be", "ru" }, { "kk", "ru" }, { "ky", "ru" }, { "ca", "es" }, { "gl", "es" }, { "eu", "es" } };

        public readonly string Lang;

        public Words(string lang)
        {
            Lang = Knows(lang) ? lang : "en";
        }

        static string Find(string[,] table, string code)
        {
            for (int i = 0; i < table.GetLength(0); i++) if (table[i, 0] == code) return table[i, 1];
            return null;
        }

        public static bool Knows(string lang) { return Find(Names, lang) != null; }

        /// <summary>То же правило, что в desktop/words.mjs: первый язык системы, на котором говорит Listo, а русский из списка важнее английского</summary>
        public static string Guess(IEnumerable<string> list)
        {
            string first = null;
            bool ru = false;
            foreach (string tag in list)
            {
                string code = tag.ToLowerInvariant().Split('-')[0];
                if (!Knows(code)) code = Find(Near, code);
                if (code == null) continue;
                if (first == null) first = code;
                if (code == "ru") ru = true;
            }
            return first == null ? "en" : first == "en" && ru ? "ru" : first;
        }

        string Say(string ru, string en, string es, string de, string fr, string pt)
        {
            switch (Lang)
            {
                case "ru": return ru;
                case "es": return es;
                case "de": return de;
                case "fr": return fr;
                case "pt": return pt;
                default: return en;
            }
        }

        static string Put(string text, params object[] parts)
        {
            return string.Format(CultureInfo.InvariantCulture, text, parts);
        }

        // Шапка
        public string SetupTitle(string version) { return version == "" ? Say("Установка Listo", "Listo Setup", "Instalación de Listo", "Installation von Listo", "Installation de Listo", "Instalação do Listo") : Put(Say(
            "Установка Listo {0}",
            "Listo {0} Setup",
            "Instalación de Listo {0}",
            "Installation von Listo {0}",
            "Installation de Listo {0}",
            "Instalação do Listo {0}"), version); }
        public string UpdateTitle(string version) { return Put(Say(
            "Обновление до Listo {0}",
            "Update to Listo {0}",
            "Actualización a Listo {0}",
            "Aktualisierung auf Listo {0}",
            "Mise à jour vers Listo {0}",
            "Atualização para o Listo {0}"), version); }
        public string RemoveTitle { get { return Say("Удаление Listo", "Uninstall Listo", "Desinstalar Listo", "Listo deinstallieren", "Désinstaller Listo", "Desinstalar o Listo"); } }
        /// <summary>Как этот язык называет себя сам</summary>
        public string Own { get { return Find(Names, Lang); } }
        public string Language { get { return Say("Язык", "Language", "Idioma", "Sprache", "Langue", "Idioma"); } }
        public string Minimize { get { return Say("Свернуть", "Minimize", "Minimizar", "Minimieren", "Réduire", "Minimizar"); } }
        public string Close { get { return Say("Закрыть", "Close", "Cerrar", "Schließen", "Fermer", "Fechar"); } }

        // Перед установкой
        public string LeadNew { get { return Say(
            "Программа для PDF. Файлы остаются у вас.",
            "An app for PDF. Your files stay with you.",
            "Una aplicación para PDF. Tus archivos se quedan contigo.",
            "Ein Programm für PDF. Ihre Dateien bleiben bei Ihnen.",
            "Une application pour les PDF. Vos fichiers restent chez vous.",
            "Um aplicativo para PDF. Seus arquivos ficam com você."); } }
        public string LeadRenamed { get { return Say(
            "Оттиск теперь называется Listo.\nФайлы, печати и настройки останутся на месте.",
            "Ottisk is now called Listo.\nYour files, stamps and settings will stay in place.",
            "Ottisk ahora se llama Listo.\nTus archivos, sellos y ajustes seguirán en su sitio.",
            "Ottisk heißt jetzt Listo.\nIhre Dateien, Stempel und Einstellungen bleiben erhalten.",
            "Ottisk s’appelle désormais Listo.\nVos fichiers, tampons et paramètres restent en place.",
            "O Ottisk agora se chama Listo.\nSeus arquivos, carimbos e configurações continuam no lugar."); } }
        public string LeadUpdate(string version) { return Put(Say(
            "Сейчас установлена версия {0}.\nФайлы, печати и настройки останутся на месте.",
            "Version {0} is installed now.\nYour files, stamps and settings will stay in place.",
            "Ahora está instalada la versión {0}.\nTus archivos, sellos y ajustes seguirán en su sitio.",
            "Installiert ist jetzt Version {0}.\nIhre Dateien, Stempel und Einstellungen bleiben erhalten.",
            "La version {0} est actuellement installée.\nVos fichiers, tampons et paramètres restent en place.",
            "A versão {0} está instalada agora.\nSeus arquivos, carimbos e configurações continuam no lugar."), version); }
        public string LeadSame(string version) { return Put(Say(
            "Listo {0} уже установлен.\nМожно поставить его заново, файлы и настройки останутся.",
            "Listo {0} is already installed.\nYou can install it again and keep your files and settings.",
            "Listo {0} ya está instalado.\nPuedes instalarlo de nuevo: tus archivos y ajustes se conservarán.",
            "Listo {0} ist bereits installiert.\nSie können es erneut installieren, Ihre Dateien und Einstellungen bleiben erhalten.",
            "Listo {0} est déjà installé.\nVous pouvez le réinstaller, vos fichiers et paramètres seront conservés.",
            "O Listo {0} já está instalado.\nVocê pode instalar de novo: seus arquivos e configurações serão mantidos."), version); }
        public string LeadNewer(string version) { return Put(Say(
            "Сейчас установлена версия {0}, она новее этой.",
            "Version {0} is installed now, and it is newer than this one.",
            "Ahora está instalada la versión {0}, más nueva que esta.",
            "Installiert ist Version {0}, und die ist neuer als diese.",
            "La version {0}, plus récente que celle-ci, est installée.",
            "A versão {0} está instalada, e ela é mais nova que esta."), version); }
        public string Install { get { return Say("Установить", "Install", "Instalar", "Installieren", "Installer", "Instalar"); } }
        public string Update { get { return Say("Обновить", "Update", "Actualizar", "Aktualisieren", "Mettre à jour", "Atualizar"); } }
        public string InstallAgain { get { return Say("Установить заново", "Install again", "Instalar de nuevo", "Erneut installieren", "Réinstaller", "Instalar de novo"); } }
        public string InstallOlder(string version) { return Put(Say("Установить {0}", "Install {0}", "Instalar {0}", "{0} installieren", "Installer {0}", "Instalar {0}"), version); }
        public string Takes(string size, string drive) { return Put(Say(
            "Займёт {0} на диске {1}",
            "Takes up {0} on drive {1}",
            "Ocupará {0} en el disco {1}",
            "Benötigt {0} auf Laufwerk {1}",
            "Occupera {0} sur le disque {1}",
            "Vai ocupar {0} no disco {1}"), size, drive); }
        public string Options { get { return Say("Параметры", "Options", "Opciones", "Optionen", "Options", "Opções"); } }

        // Параметры
        public string ForAll { get { return Say(
            "Для всех пользователей компьютера",
            "For everyone who uses this computer",
            "Para todos los usuarios de este ordenador",
            "Für alle, die diesen Computer benutzen",
            "Pour tous les utilisateurs de cet ordinateur",
            "Para todos os usuários deste computador"); } }
        public string ForAllNote { get { return Say(
            "Windows попросит разрешение администратора",
            "Windows will ask for administrator permission",
            "Windows pedirá permiso de administrador",
            "Windows fragt nach Administratorrechten",
            "Windows demandera l’autorisation d’un administrateur",
            "O Windows vai pedir permissão de administrador"); } }
        public string Shortcut { get { return Say(
            "Ярлык на рабочем столе",
            "Desktop shortcut",
            "Acceso directo en el escritorio",
            "Verknüpfung auf dem Desktop",
            "Raccourci sur le bureau",
            "Atalho na área de trabalho"); } }
        public string Folder { get { return Say("Папка", "Folder", "Carpeta", "Ordner", "Dossier", "Pasta"); } }
        public string Change { get { return Say("Изменить", "Change", "Cambiar", "Ändern", "Modifier", "Alterar"); } }
        public string PickFolder { get { return Say("Куда установить Listo", "Where to install Listo", "Dónde instalar Listo", "Ordner für Listo auswählen", "Où installer Listo", "Onde instalar o Listo"); } }
        public string OptionsDone { get { return Say("Готово", "Done", "Hecho", "Fertig", "Terminé", "Pronto"); } }

        // Программа открыта
        string AppName(bool former) { return former ? Lang == "ru" ? "Оттиск" : "Ottisk" : "Listo"; }
        public string Running(bool former) { return Put(Say(
            "{0} сейчас открыт. Закройте его, чтобы продолжить.",
            "{0} is open. Close it to continue.",
            "{0} está abierto. Ciérralo para continuar.",
            "{0} ist geöffnet. Schließen Sie es, um fortzufahren.",
            "{0} est ouvert. Fermez-le pour continuer.",
            "O {0} está aberto. Feche-o para continuar."), AppName(former)); }
        public string CloseAndGo(bool former) { return Put(Say(
            "Закрыть {0} и продолжить",
            "Close {0} and continue",
            "Cerrar {0} y continuar",
            "{0} schließen und fortfahren",
            "Fermer {0} et continuer",
            "Fechar o {0} e continuar"), AppName(former)); }
        public string StillRunning(bool former) { return Put(Say(
            "{0} ещё открыт.\nЗакройте его окно сами и продолжите.",
            "{0} is still open.\nClose its window yourself, then continue.",
            "{0} sigue abierto.\nCierra su ventana y continúa.",
            "{0} ist noch geöffnet.\nSchließen Sie das Fenster selbst und fahren Sie dann fort.",
            "{0} est encore ouvert.\nFermez vous-même sa fenêtre, puis continuez.",
            "O {0} ainda está aberto.\nFeche a janela dele e continue."), AppName(former)); }
        public string Continue { get { return Say("Продолжить", "Continue", "Continuar", "Fortfahren", "Continuer", "Continuar"); } }
        public string Closing { get { return Say("Закрываю…", "Closing…", "Cerrando…", "Wird geschlossen …", "Fermeture…", "Fechando…"); } }

        // Идёт работа
        public string Percent(string stage, double part) { return Put(Say("{0}, {1}\u00a0%", "{0}, {1}%", "{0}, {1}\u00a0%", "{0}, {1}\u00a0%", "{0}, {1}\u00a0%", "{0}, {1}%"), stage, Math.Floor(part * 100)); }
        public string StageClose { get { return Say(
            "Жду, пока Listo закроется",
            "Waiting for Listo to close",
            "Esperando a que Listo se cierre",
            "Warten, bis Listo geschlossen ist",
            "En attente de la fermeture de Listo",
            "Esperando o Listo fechar"); } }
        public string StageOld { get { return Say(
            "Убираю прежнюю версию",
            "Removing the previous version",
            "Quitando la versión anterior",
            "Vorherige Version wird entfernt",
            "Suppression de la version précédente",
            "Removendo a versão anterior"); } }
        public string StageUnpack { get { return Say(
            "Распаковываю файлы",
            "Unpacking files",
            "Descomprimiendo los archivos",
            "Dateien werden entpackt",
            "Extraction des fichiers",
            "Descompactando os arquivos"); } }
        public string StageCopy { get { return Say("Копирую файлы", "Copying files", "Copiando los archivos", "Dateien werden kopiert", "Copie des fichiers", "Copiando os arquivos"); } }
        public string StageLast { get { return Say("Заканчиваю", "Finishing", "Terminando", "Wird abgeschlossen", "Finalisation", "Finalizando"); } }
        public string StageRemove { get { return Say("Удаляю Listo", "Removing Listo", "Quitando Listo", "Listo wird entfernt", "Suppression de Listo", "Removendo o Listo"); } }
        public string AskingWindows { get { return Say(
            "Жду разрешения Windows",
            "Waiting for Windows permission",
            "Esperando el permiso de Windows",
            "Warten auf die Erlaubnis von Windows",
            "En attente de l’autorisation de Windows",
            "Esperando a permissão do Windows"); } }

        // Готово
        public string Ready { get { return Say("Готово", "Ready", "¡Listo!", "Fertig", "C’est prêt", "Pronto"); } }
        public string ReadyNote { get { return Say(
            "Так переводится listo с испанского.",
            "That’s what listo means in Spanish.",
            "Su propio nombre lo dice.",
            "Das bedeutet „listo“ auf Spanisch.",
            "C’est ce que veut dire «\u00a0listo\u00a0» en espagnol.",
            "É o que “listo” quer dizer em espanhol."); } }
        public string Open { get { return Say("Открыть Listo", "Open Listo", "Abrir Listo", "Listo öffnen", "Ouvrir Listo", "Abrir o Listo"); } }
        public string Opening { get { return Say("Открываю…", "Opening…", "Abriendo…", "Wird geöffnet …", "Ouverture…", "Abrindo…"); } }

        public string Updated { get { return Say("Listo обновлён", "Listo is updated", "Listo se ha actualizado", "Listo ist aktualisiert", "Listo est à jour", "O Listo foi atualizado"); } }
        public string UpdatedNote { get { return Say(
            "Сейчас он откроется снова.",
            "It will open again in a moment.",
            "Enseguida se abrirá de nuevo.",
            "Es öffnet sich gleich wieder.",
            "Il va se rouvrir dans un instant.",
            "Ele vai abrir de novo em instantes."); } }

        // Не вышло
        public string NotInstalled { get { return Say(
            "Listo не установился",
            "Listo wasn’t installed",
            "Listo no se instaló",
            "Listo wurde nicht installiert",
            "Listo n’a pas été installé",
            "O Listo não foi instalado"); } }
        public string NotUpdated { get { return Say(
            "Listo не обновился",
            "Listo wasn’t updated",
            "Listo no se actualizó",
            "Listo wurde nicht aktualisiert",
            "Listo n’a pas été mis à jour",
            "O Listo não foi atualizado"); } }
        public string NoSpace(string drive, string free, string need) { return Put(Say(
            "На диске {0} свободно {1}, а нужно {2}.\nОсвободите место и повторите.",
            "Listo needs {2} on drive {0}, and only {1} is free.\nFree up some space and try again.",
            "Listo necesita {2} en el disco {0} y solo quedan {1}.\nLibera espacio y prueba de nuevo.",
            "Listo braucht {2} auf Laufwerk {0}, frei sind nur {1}.\nGeben Sie Speicherplatz frei und versuchen Sie es erneut.",
            "Listo a besoin de {2} sur le disque {0}, et il ne reste que {1}.\nLibérez de l’espace et réessayez.",
            "O Listo precisa de {2} no disco {0}, e só há {1} livres.\nLibere espaço e tente de novo."), drive, free, need); }
        public string NoWriting(string folder) { return Put(Say(
            "В папку {0} нельзя записывать.\nВыберите в параметрах другую.",
            "Listo can’t write to {0}.\nChoose another folder in the options.",
            "Listo no puede escribir en la carpeta {0}.\nElige otra en las opciones.",
            "Listo kann nicht in den Ordner {0} schreiben.\nWählen Sie in den Optionen einen anderen.",
            "Listo ne peut pas écrire dans le dossier {0}.\nChoisissez-en un autre dans les options.",
            "O Listo não pode gravar na pasta {0}.\nEscolha outra nas opções."), folder); }
        public string NoPermission { get { return Say(
            "Windows не получил разрешения администратора.\nПовторите или установите Listo только для себя.",
            "Windows didn’t get administrator permission.\nTry again or install Listo just for yourself.",
            "Windows no recibió el permiso de administrador.\nPrueba de nuevo o instala Listo solo para ti.",
            "Windows hat keine Administratorrechte erhalten.\nVersuchen Sie es erneut oder installieren Sie Listo nur für sich.",
            "Windows n’a pas reçu l’autorisation d’un administrateur.\nRéessayez ou installez Listo uniquement pour vous.",
            "O Windows não recebeu a permissão de administrador.\nTente de novo ou instale o Listo só para você."); } }
        public string NoPermissionForAll { get { return Say(
            "Windows не получил разрешения администратора.\nListo установлен для всех, и без разрешения его не обновить.",
            "Windows didn’t get administrator permission.\nListo is installed for everyone and can’t be updated without it.",
            "Windows no recibió el permiso de administrador.\nListo está instalado para todos y sin ese permiso no se puede actualizar.",
            "Windows hat keine Administratorrechte erhalten.\nListo ist für alle installiert und lässt sich ohne diese Rechte nicht aktualisieren.",
            "Windows n’a pas reçu l’autorisation d’un administrateur.\nListo est installé pour tous et ne peut pas être mis à jour sans elle.",
            "O Windows não recebeu a permissão de administrador.\nO Listo está instalado para todos e não pode ser atualizado sem ela."); } }
        public string Broken { get { return Say(
            "Файл установщика повреждён.\nСкачайте его ещё раз.",
            "The installer file is damaged.\nDownload it again.",
            "El archivo del instalador está dañado.\nDescárgalo de nuevo.",
            "Die Installationsdatei ist beschädigt.\nLaden Sie sie noch einmal herunter.",
            "Le fichier d’installation est endommagé.\nTéléchargez-le de nouveau.",
            "O arquivo do instalador está danificado.\nBaixe de novo."); } }
        public string Stopped(int code) { return Put(Say(
            "Установщик остановился, код {0}. Попробуйте ещё раз.\nНе поможет, скачайте Listo-Portable: ему установка не нужна.",
            "The installer stopped with code {0}. Try again.\nIf that doesn’t help, download Listo-Portable: it needs no installation.",
            "El instalador se detuvo con el código {0}. Prueba de nuevo.\nSi no ayuda, descarga Listo-Portable: no necesita instalación.",
            "Die Installation wurde mit Code {0} beendet. Versuchen Sie es erneut.\nHilft das nicht, laden Sie Listo-Portable herunter: Es braucht keine Installation.",
            "Le programme d’installation s’est arrêté avec le code {0}. Réessayez.\nSi cela ne suffit pas, téléchargez Listo-Portable\u00a0: il ne demande aucune installation.",
            "O instalador parou com o código {0}. Tente de novo.\nSe não adiantar, baixe o Listo-Portable: ele não precisa de instalação."), code); }
        public string Again { get { return Say("Повторить", "Try again", "Reintentar", "Erneut versuchen", "Réessayer", "Tentar de novo"); } }
        public string DownloadAgain { get { return Say(
            "Открыть страницу загрузки",
            "Open the download page",
            "Abrir la página de descarga",
            "Downloadseite öffnen",
            "Ouvrir la page de téléchargement",
            "Abrir a página de download"); } }

        // Удаление
        public string AskRemove { get { return Say(
            "Удалить Listo с этого компьютера?",
            "Remove Listo from this computer?",
            "¿Quitar Listo de este ordenador?",
            "Listo von diesem Computer entfernen?",
            "Supprimer Listo de cet ordinateur\u00a0?",
            "Remover o Listo deste computador?"); } }
        public string RemoveData { get { return Say(
            "Удалить и мои данные",
            "Delete my data too",
            "Eliminar también mis datos",
            "Auch meine Daten löschen",
            "Supprimer aussi mes données",
            "Excluir também os meus dados"); } }
        public string RemoveDataNote { get { return Say(
            "Файлы на столе, печати, сценарии и настройки. Документы в ваших папках останутся.",
            "Files on the desk, stamps, workflows and settings. Documents in your folders will stay.",
            "Archivos de la mesa, sellos, flujos y ajustes. Los documentos de tus carpetas se quedarán.",
            "Dateien auf dem Tisch, Stempel, Abläufe und Einstellungen. Dokumente in Ihren Ordnern bleiben.",
            "Fichiers sur la table, tampons, scénarios et paramètres. Les documents de vos dossiers resteront.",
            "Arquivos na mesa, carimbos, fluxos e configurações. Os documentos das suas pastas ficam."); } }
        public string Remove { get { return Say("Удалить", "Remove", "Quitar", "Entfernen", "Supprimer", "Remover"); } }
        public string RemoveAll { get { return Say(
            "Удалить вместе с данными",
            "Remove with my data",
            "Quitar con mis datos",
            "Mit meinen Daten entfernen",
            "Supprimer avec mes données",
            "Remover com os meus dados"); } }
        public string Removed { get { return Say("Listo удалён", "Listo is removed", "Listo se ha desinstalado", "Listo ist entfernt", "Listo est supprimé", "O Listo foi removido"); } }
        public string DataKept { get { return Say(
            "Ваши данные остались на компьютере.\nПоставите Listo снова, и всё будет на месте.",
            "Your data is still on this computer.\nInstall Listo again and everything will be back.",
            "Tus datos siguen en este ordenador.\nSi instalas Listo de nuevo, todo estará en su sitio.",
            "Ihre Daten sind noch auf diesem Computer.\nWenn Sie Listo wieder installieren, ist alles an seinem Platz.",
            "Vos données sont toujours sur cet ordinateur.\nSi vous réinstallez Listo, tout sera à sa place.",
            "Seus dados continuam neste computador.\nSe você instalar o Listo de novo, tudo estará no lugar."); } }
        public string DataGone { get { return Say(
            "Его данные тоже удалены.",
            "Its data is deleted too.",
            "Sus datos también se han eliminado.",
            "Auch seine Daten sind gelöscht.",
            "Ses données sont supprimées aussi.",
            "Os dados dele também foram excluídos."); } }
        public string NotRemoved { get { return Say(
            "Listo не удалился",
            "Listo wasn’t removed",
            "Listo no se desinstaló",
            "Listo wurde nicht entfernt",
            "Listo n’a pas été supprimé",
            "O Listo não foi removido"); } }
        public string Busy { get { return Say(
            "Файлы прежней версии держит другая программа.\nПерезагрузите компьютер и попробуйте снова.",
            "Another program is using the files of the previous version.\nRestart the computer and try again.",
            "Otro programa está usando los archivos de la versión anterior.\nReinicia el ordenador y prueba de nuevo.",
            "Ein anderes Programm verwendet Dateien der vorherigen Version.\nStarten Sie den Computer neu und versuchen Sie es noch einmal.",
            "Un autre programme utilise les fichiers de la version précédente.\nRedémarrez l’ordinateur et réessayez.",
            "Outro programa está usando os arquivos da versão anterior.\nReinicie o computador e tente de novo."); } }
        public string Left(string folder) { return string.Format(Say(
            "Часть файлов держит другая программа. Повторите.\nНе поможет, удалите после перезагрузки папку {0}.",
            "Another program is using some of the files. Try again.\nIf that doesn’t help, restart and delete the folder {0}.",
            "Otro programa está usando algunos archivos. Prueba de nuevo.\nSi no ayuda, reinicia y elimina la carpeta {0}.",
            "Ein anderes Programm verwendet einige Dateien. Versuchen Sie es erneut.\nHilft das nicht, starten Sie neu und löschen Sie den Ordner {0}.",
            "Un autre programme utilise certains fichiers. Réessayez.\nSi cela ne suffit pas, redémarrez et supprimez le dossier {0}.",
            "Outro programa está usando alguns dos arquivos. Tente de novo.\nSe não adiantar, reinicie e exclua a pasta {0}."), Typeset.Shorten(folder, 17, 300)); }

        /// <summary>320 МБ, 1,1 ГБ</summary>
        public string Size(long bytes)
        {
            double mb = bytes / 1048576.0;
            if (mb < 1000) return Math.Max(1, Math.Round(mb)).ToString("0", CultureInfo.InvariantCulture) + "\u00a0" + Say("МБ", "MB", "MB", "MB", "Mo", "MB");
            string gb = (mb / 1024).ToString("0.#", CultureInfo.InvariantCulture);
            return (Lang == "en" ? gb : gb.Replace('.', ',')) + "\u00a0" + Say("ГБ", "GB", "GB", "GB", "Go", "GB");
        }
    }
}
