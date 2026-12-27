using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace Listo.Setup
{
    /// <summary>Уже установленная программа: Listo или Ottisk, как он назывался до версии 1.1.</summary>
    sealed class Installed
    {
        public string Folder;
        public string Version;
        public bool ForAll;
        public bool Former;
        public bool Shortcut;
        public string Lang;
    }

    /// <summary>Что окну нужно узнать у Windows.</summary>
    static class Machine
    {
        // Реестр

        static RegistryKey Hive(bool all)
        {
            return RegistryKey.OpenBaseKey(all ? RegistryHive.LocalMachine : RegistryHive.CurrentUser, RegistryView.Registry64);
        }

        static string Value(bool all, string key, string name)
        {
            using (var hive = Hive(all))
            using (var k = hive.OpenSubKey(key)) return k == null ? null : k.GetValue(name) as string;
        }

        /// <summary>Записи делает electron-builder: templates/nsis/include/installer.nsh, registryAddInstallInfo.</summary>
        public static Installed Find(string guid)
        {
            foreach (bool all in new[] { false, true })
            {
                string folder = Value(all, @"Software\" + guid, "InstallLocation");
                if (string.IsNullOrEmpty(folder)) continue;
                string link = Value(all, @"Software\" + guid, "ShortcutName") ?? "Listo";
                var found = new Installed
                {
                    Folder = folder.TrimEnd('\\'),
                    ForAll = all,
                    Former = string.Equals(link, "Ottisk", StringComparison.OrdinalIgnoreCase),
                    Version = Value(all, @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + guid, "DisplayVersion") ?? "",
                };
                var desk = Environment.GetFolderPath(all ? Environment.SpecialFolder.CommonDesktopDirectory : Environment.SpecialFolder.DesktopDirectory);
                found.Shortcut = File.Exists(Path.Combine(desk, link + ".lnk"));
                found.Lang = Picked(found.Folder);
                return found;
            }
            return null;
        }

        /// <summary>Язык, выбранный при прошлой установке: его хранит desktop/installer.nsh</summary>
        static string Picked(string folder)
        {
            try
            {
                string lang = File.ReadAllText(Path.Combine(folder, @"resources\lang")).Trim();
                return Words.Knows(lang) ? lang : null;
            }
            catch (Exception) { return null; }
        }

        /// <summary>
        /// На каком языке программа говорит с этим человеком: выбранном в её настройках (desktop/main.mjs, window.json),
        /// а если там не выбирали, то при установке. Данные Ottisk получают новое имя только при первом запуске Listo.
        /// </summary>
        public static string Spoken(string folder)
        {
            string data = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            foreach (string name in new[] { "Listo", "Ottisk" })
            {
                try
                {
                    var lang = Regex.Match(File.ReadAllText(Path.Combine(data, name, "window.json")), "\"lang\":\"(\\w+)\"");
                    if (lang.Success && Words.Knows(lang.Groups[1].Value)) return lang.Groups[1].Value;
                }
                catch (Exception) { }
            }
            return string.IsNullOrEmpty(folder) ? null : Picked(folder);
        }

        /// <summary>Язык по списку языков Windows</summary>
        public static string Lang()
        {
            var list = new List<string>();
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile"))
                    if (k != null) list.AddRange(k.GetValue("Languages") as string[] ?? new string[0]);
            }
            catch (Exception) { }
            if (list.Count == 0) list.Add(System.Globalization.CultureInfo.CurrentUICulture.Name);
            return Words.Guess(list);
        }

        public static bool Dark()
        {
            try
            {
                using (var k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                    return k != null && Convert.ToInt32(k.GetValue("AppsUseLightTheme", 1)) == 0;
            }
            catch (Exception) { return false; }
        }

        public static bool Elevated()
        {
            using (var me = WindowsIdentity.GetCurrent()) return new WindowsPrincipal(me).IsInRole(WindowsBuiltInRole.Administrator);
        }

        // Папки и диски

        public static string Programs(bool all)
        {
            if (all) return Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            IntPtr p;
            var id = new Guid("5CD7AEE2-2219-4A67-B85D-6C9CE15660CB");
            if (SHGetKnownFolderPath(ref id, 0x8000, IntPtr.Zero, out p) == 0)
            {
                string found = Marshal.PtrToStringUni(p);
                Marshal.FreeCoTaskMem(p);
                return found;
            }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
        }

        /// <summary>Ближайшая папка, которая уже есть: у новой ещё ничего не спросить.</summary>
        static string Existing(string folder)
        {
            while (!string.IsNullOrEmpty(folder) && !Directory.Exists(folder)) folder = Path.GetDirectoryName(folder);
            return folder;
        }

        public static long Free(string folder)
        {
            ulong free, total, all;
            string near = Existing(folder);
            return near != null && GetDiskFreeSpaceEx(near, out free, out total, out all) ? (long)Math.Min(free, long.MaxValue) : long.MaxValue;
        }

        public static string Drive(string folder)
        {
            string root = Path.GetPathRoot(folder) ?? folder;
            return root.TrimEnd('\\');
        }

        public static bool CanWrite(string folder)
        {
            string near = Existing(folder);
            if (near == null) return false;
            string probe = Path.Combine(near, "listo-" + Guid.NewGuid().ToString("N"));
            try
            {
                Directory.CreateDirectory(probe);
                Directory.Delete(probe);
                return true;
            }
            catch (Exception) { return false; }
        }

        /// <summary>
        /// Сколько уже записано. Размер файла, в который ещё пишут, Windows в списке папки не обновляет,
        /// поэтому крупные и пустые спрашиваем поимённо.
        /// </summary>
        public static long Written(string folder)
        {
            long sum = 0;
            try
            {
                foreach (var f in new DirectoryInfo(folder).EnumerateFiles("*", SearchOption.AllDirectories))
                {
                    long size = f.Length;
                    sum += size == 0 || size > 4 << 20 ? Math.Max(size, OpenSize(f.FullName)) : size;
                }
            }
            catch (Exception) { }
            return sum;
        }

        public static long OpenSize(string file)
        {
            IntPtr h = CreateFile(file, 0, 7, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (h == new IntPtr(-1)) return 0;
            long size;
            bool ok = GetFileSizeEx(h, out size);
            CloseHandle(h);
            return ok ? size : 0;
        }

        // Программы

        /// <summary>Кто сейчас работает из этой папки. Копия программы с флешки сюда не попадёт, её установка не касается.</summary>
        public static List<Process> Running(string folder)
        {
            var list = new List<Process>();
            if (string.IsNullOrEmpty(folder)) return list;
            string start = folder.TrimEnd('\\') + "\\";
            foreach (var p in Process.GetProcesses())
            {
                string path = PathOf(p.Id);
                if (path != null && path.StartsWith(start, StringComparison.OrdinalIgnoreCase)) list.Add(p);
                else p.Dispose();
            }
            return list;
        }

        static string PathOf(int id)
        {
            IntPtr h = OpenProcess(0x1000, false, id);
            if (h == IntPtr.Zero) return null;
            var name = new StringBuilder(1024);
            int size = name.Capacity;
            bool ok = QueryFullProcessImageName(h, 0, name, ref size);
            CloseHandle(h);
            return ok ? name.ToString() : null;
        }

        /// <summary>Есть ли у программы из этой папки видимое окно</summary>
        public static bool HasWindow(string folder)
        {
            var all = Running(folder);
            bool yes = all.Any(p => p.MainWindowHandle != IntPtr.Zero && IsWindowVisible(p.MainWindowHandle));
            foreach (var p in all) p.Dispose();
            return yes;
        }

        /// <param name="commands">Прервать и команды listo, которые работают в терминалах: окно у них есть, но его не видно</param>
        public static void AskToClose(string folder, bool commands)
        {
            var hidden = new HashSet<uint>();
            foreach (var p in Running(folder))
            {
                try { if (p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow(); else hidden.Add((uint)p.Id); }
                catch (Exception) { }
                p.Dispose();
            }
            if (commands) EnumWindows((window, _) =>
            {
                uint owner;
                var kind = new StringBuilder(64);
                GetWindowThreadProcessId(window, out owner);
                if (hidden.Contains(owner) && GetClassName(window, kind, 64) > 0 && kind.ToString() == "Chrome_WidgetWin_1") PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
                return true;
            }, IntPtr.Zero);
        }

        /// <summary>
        /// Открывает программу от имени человека, даже если сам установщик запущен администратором:
        /// иначе в её окно нельзя было бы перетащить файл из Проводника.
        /// </summary>
        public static void Open(string file)
        {
            if (Elevated()) Process.Start(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"), "\"" + file + "\"");
            else Process.Start(new ProcessStartInfo(file) { WorkingDirectory = Path.GetDirectoryName(file), UseShellExecute = true });
        }

        /// <summary>Обычное окно Windows для выбора папки. В .NET Framework его нет, поэтому зовём сами.</summary>
        public static string PickFolder(IntPtr owner, string title, string start)
        {
            var dialog = (IFileOpenDialog)new FileOpenDialog();
            try
            {
                uint options;
                dialog.GetOptions(out options);
                dialog.SetOptions(options | 0x20 | 0x40 | 0x800);
                dialog.SetTitle(title);
                IShellItem item;
                var id = typeof(IShellItem).GUID;
                string near = Existing(start);
                if (near != null && SHCreateItemFromParsingName(near, IntPtr.Zero, ref id, out item) == 0) dialog.SetFolder(item);
                if (dialog.Show(owner) != 0) return null;
                dialog.GetResult(out item);
                string path;
                item.GetDisplayName(0x80058000, out path);
                return path;
            }
            finally { Marshal.ReleaseComObject(dialog); }
        }

        /// <summary>Мигнуть кнопкой на панели задач, если человек ушёл в другое окно</summary>
        public static void Blink(IntPtr window)
        {
            var info = new FlashInfo { Size = (uint)Marshal.SizeOf(typeof(FlashInfo)), Window = window, Flags = 2 | 12, Count = 3 };
            FlashWindowEx(ref info);
        }

        // Вызовы Windows

        [StructLayout(LayoutKind.Sequential)]
        struct FlashInfo { public uint Size; public IntPtr Window; public uint Flags; public uint Count; public uint Timeout; }

        [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FlashInfo info);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
        delegate bool See(IntPtr window, IntPtr extra);
        [DllImport("user32.dll")] static extern bool EnumWindows(See see, IntPtr extra);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint what, IntPtr w, IntPtr l);
        [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid id, out IShellItem item);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetDiskFreeSpaceEx(string folder, out ulong free, out ulong total, out ulong allFree);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFile(string file, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);
        [DllImport("kernel32.dll")] static extern bool GetFileSizeEx(IntPtr file, out long size);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int id);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);

        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class FileOpenDialog { }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellItem
        {
            void BindToHandler(IntPtr context, ref Guid handler, ref Guid id, out IntPtr result);
            void GetParent(out IShellItem parent);
            void GetDisplayName(uint kind, [MarshalAs(UnmanagedType.LPWStr)] out string name);
            void GetAttributes(uint mask, out uint attributes);
            void Compare(IShellItem other, uint hint, out int order);
        }

        [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IFileOpenDialog
        {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(uint count, IntPtr types);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr events, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint options);
            void GetOptions(out uint options);
            void SetDefaultFolder(IShellItem item);
            void SetFolder(IShellItem item);
            void GetFolder(out IShellItem item);
            void GetCurrentSelection(out IShellItem item);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void GetResult(out IShellItem item);
        }
    }
}
