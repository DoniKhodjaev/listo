using System;
using System.Globalization;

namespace Listo.Setup
{
    /// <summary>Всё, что говорит окно. Русский и английский тексты стоят рядом, чтобы менялись вместе.</summary>
    sealed class Words
    {
        public readonly bool Ru;

        public Words(string lang)
        {
            Ru = lang == "ru";
        }

        string Say(string ru, string en)
        {
            return Ru ? ru : en;
        }

        static string Put(string text, params object[] parts)
        {
            return string.Format(CultureInfo.InvariantCulture, text, parts);
        }

        public string Lang { get { return Ru ? "ru" : "en"; } }

        // Шапка
        public string SetupTitle(string version) { return version == "" ? Say("Установка Listo", "Listo Setup") : Put(Say("Установка Listo {0}", "Listo {0} Setup"), version); }
        public string UpdateTitle(string version) { return Put(Say("Обновление до Listo {0}", "Update to Listo {0}"), version); }
        public string RemoveTitle { get { return Say("Удаление Listo", "Uninstall Listo"); } }
        public string OtherLanguage { get { return Say("English", "Русский"); } }
        public string Minimize { get { return Say("Свернуть", "Minimize"); } }
        public string Close { get { return Say("Закрыть", "Close"); } }

        // Перед установкой
        public string LeadNew { get { return Say("Программа для PDF. Файлы остаются у вас.", "An app for PDF. Your files stay with you."); } }
        public string LeadRenamed { get { return Say("Оттиск теперь называется Listo.\nФайлы, печати и настройки останутся на месте.", "Ottisk is now called Listo.\nYour files, stamps and settings will stay in place."); } }
        public string LeadUpdate(string version) { return Put(Say("Сейчас установлена версия {0}.\nФайлы, печати и настройки останутся на месте.", "Version {0} is installed now.\nYour files, stamps and settings will stay in place."), version); }
        public string LeadSame(string version) { return Put(Say("Listo {0} уже установлен.\nМожно поставить его заново, файлы и настройки останутся.", "Listo {0} is already installed.\nYou can install it again and keep your files and settings."), version); }
        public string LeadNewer(string version) { return Put(Say("Сейчас установлена версия {0}, она новее этой.", "Version {0} is installed now, and it is newer than this one."), version); }
        public string Install { get { return Say("Установить", "Install"); } }
        public string Update { get { return Say("Обновить", "Update"); } }
        public string InstallAgain { get { return Say("Установить заново", "Install again"); } }
        public string InstallOlder(string version) { return Put(Say("Установить {0}", "Install {0}"), version); }
        public string Takes(string size, string drive) { return Put(Say("Займёт {0} на диске {1}", "Takes up {0} on drive {1}"), size, drive); }
        public string Options { get { return Say("Параметры", "Options"); } }

        // Параметры
        public string ForAll { get { return Say("Для всех пользователей компьютера", "For everyone who uses this computer"); } }
        public string ForAllNote { get { return Say("Windows попросит разрешение администратора", "Windows will ask for administrator permission"); } }
        public string Shortcut { get { return Say("Ярлык на рабочем столе", "Desktop shortcut"); } }
        public string Folder { get { return Say("Папка", "Folder"); } }
        public string Change { get { return Say("Изменить", "Change"); } }
        public string PickFolder { get { return Say("Куда установить Listo", "Where to install Listo"); } }
        public string OptionsDone { get { return Say("Готово", "Done"); } }

        // Программа открыта
        string AppName(bool former) { return former ? Say("Оттиск", "Ottisk") : "Listo"; }
        public string Running(bool former) { return Put(Say("{0} сейчас открыт. Закройте его, чтобы продолжить.", "{0} is open. Close it to continue."), AppName(former)); }
        public string CloseAndGo(bool former) { return Put(Say("Закрыть {0} и продолжить", "Close {0} and continue"), AppName(former)); }
        public string StillRunning(bool former) { return Put(Say("{0} ещё открыт.\nЗакройте его окно сами и продолжите.", "{0} is still open.\nClose its window yourself, then continue."), AppName(former)); }
        public string Continue { get { return Say("Продолжить", "Continue"); } }
        public string Closing { get { return Say("Закрываю…", "Closing…"); } }

        // Идёт работа
        public string Percent(string stage, double part) { return Put(Say("{0}, {1}\u00a0%", "{0}, {1}%"), stage, Math.Floor(part * 100)); }
        public string StageClose { get { return Say("Жду, пока Listo закроется", "Waiting for Listo to close"); } }
        public string StageOld { get { return Say("Убираю прежнюю версию", "Removing the previous version"); } }
        public string StageUnpack { get { return Say("Распаковываю файлы", "Unpacking files"); } }
        public string StageCopy { get { return Say("Копирую файлы", "Copying files"); } }
        public string StageLast { get { return Say("Заканчиваю", "Finishing"); } }
        public string StageRemove { get { return Say("Удаляю Listo", "Removing Listo"); } }
        public string AskingWindows { get { return Say("Жду разрешения Windows", "Waiting for Windows permission"); } }

        // Готово
        public string Ready { get { return Say("Готово", "Ready"); } }
        public string ReadyNote { get { return Say("Так переводится listo с испанского.", "That’s what listo means in Spanish."); } }
        public string Open { get { return Say("Открыть Listo", "Open Listo"); } }
        public string Opening { get { return Say("Открываю…", "Opening…"); } }

        public string Updated { get { return Say("Listo обновлён", "Listo is updated"); } }
        public string UpdatedNote { get { return Say("Сейчас он откроется снова.", "It will open again in a moment."); } }

        // Не вышло
        public string NotInstalled { get { return Say("Listo не установился", "Listo wasn’t installed"); } }
        public string NotUpdated { get { return Say("Listo не обновился", "Listo wasn’t updated"); } }
        public string NoSpace(string drive, string free, string need) { return Put(Say("На диске {0} свободно {1}, а нужно {2}.\nОсвободите место и повторите.", "Listo needs {2} on drive {0}, and only {1} is free.\nFree up some space and try again."), drive, free, need); }
        public string NoWriting(string folder) { return Put(Say("В папку {0} нельзя записывать.\nВыберите в параметрах другую.", "Listo can’t write to {0}.\nChoose another folder in the options."), folder); }
        public string NoPermission { get { return Say("Windows не получил разрешения администратора.\nПовторите или установите Listo только для себя.", "Windows didn’t get administrator permission.\nTry again or install Listo just for yourself."); } }
        public string NoPermissionForAll { get { return Say("Windows не получил разрешения администратора.\nListo установлен для всех, и без разрешения его не обновить.", "Windows didn’t get administrator permission.\nListo is installed for everyone and can’t be updated without it."); } }
        public string Broken { get { return Say("Файл установщика повреждён.\nСкачайте его ещё раз.", "The installer file is damaged.\nDownload it again."); } }
        public string Stopped(int code) { return Put(Say("Установщик остановился, код {0}. Попробуйте ещё раз.\nНе поможет, скачайте Listo-Portable: ему установка не нужна.", "The installer stopped with code {0}. Try again.\nIf that doesn’t help, download Listo-Portable: it needs no installation."), code); }
        public string Again { get { return Say("Повторить", "Try again"); } }
        public string DownloadAgain { get { return Say("Открыть страницу загрузки", "Open the download page"); } }

        // Удаление
        public string AskRemove { get { return Say("Удалить Listo с этого компьютера?", "Remove Listo from this computer?"); } }
        public string RemoveData { get { return Say("Удалить и мои данные", "Delete my data too"); } }
        public string RemoveDataNote { get { return Say("Файлы на столе, печати, сценарии и настройки. Документы в ваших папках останутся.", "Files on the desk, stamps, workflows and settings. Documents in your folders will stay."); } }
        public string Remove { get { return Say("Удалить", "Remove"); } }
        public string RemoveAll { get { return Say("Удалить вместе с данными", "Remove with my data"); } }
        public string Removed { get { return Say("Listo удалён", "Listo is removed"); } }
        public string DataKept { get { return Say("Ваши данные остались на компьютере.\nПоставите Listo снова, и всё будет на месте.", "Your data is still on this computer.\nInstall Listo again and everything will be back."); } }
        public string DataGone { get { return Say("Его данные тоже удалены.", "Its data is deleted too."); } }
        public string NotRemoved { get { return Say("Listo не удалился", "Listo wasn’t removed"); } }
        public string Busy { get { return Say("Файлы прежней версии держит другая программа.\nПерезагрузите компьютер и попробуйте снова.", "Another program is using the files of the previous version.\nRestart the computer and try again."); } }
        public string Left(string folder) { return string.Format(Say("Часть файлов держит другая программа. Повторите.\nНе поможет, удалите после перезагрузки папку {0}.", "Another program is using some of the files. Try again.\nIf that doesn’t help, restart and delete the folder {0}."), Typeset.Shorten(folder, 17, 300)); }

        /// <summary>320 МБ, 1,1 ГБ</summary>
        public string Size(long bytes)
        {
            double mb = bytes / 1048576.0;
            if (mb < 1000) return Math.Max(1, Math.Round(mb)).ToString("0", CultureInfo.InvariantCulture) + "\u00a0" + Say("МБ", "MB");
            string gb = (mb / 1024).ToString("0.#", CultureInfo.InvariantCulture);
            return (Ru ? gb.Replace('.', ',') : gb) + "\u00a0" + Say("ГБ", "GB");
        }
    }
}
