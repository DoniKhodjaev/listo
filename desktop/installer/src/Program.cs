using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;

namespace Listo.Setup
{
    /// <summary>
    /// Окно установщика и удаления. Его запускает desktop/installer.nsh, а само оно запускает тот же установщик молча.
    /// Если вернуть не ноль, NSIS покажет свой обычный мастер.
    /// </summary>
    static class Program
    {
        const int Fine = 0, NoWindow = 3;

        [STAThread]
        static int Main(string[] args)
        {
            bool started = false;
            try
            {
                var given = new Given(args);
                if (given.Shots) return Shots.Make(args);
                // Контрастную тему Windows обычный мастер соблюдает сам
                if (SystemParameters.HighContrast) return NoWindow;

                bool first;
                using (new Mutex(true, "Listo.Setup." + given.Guid, out first))
                {
                    if (!first) { ShowOther(); return Fine; }
                    var before = given.Remove ? null : Machine.Find(given.Guid);
                    string lang = Machine.Spoken(before != null ? before.Folder : given.Folder) ?? Machine.Lang();
                    var face = new Face(given, new Look(Machine.Dark()), lang, before);
                    if (face.Renewing) face.Renew();
                    else face.Show(given.Remove ? Page.AskRemove : Page.Ask, true);
                    var window = new SetupWindow(face);
                    window.ContentRendered += delegate { started = true; };
                    new Application { ShutdownMode = ShutdownMode.OnMainWindowClose }.Run(window);
                    return Fine;
                }
            }
            catch (Exception e)
            {
                if (args.Length > 0 && args[0] == "shots") Console.WriteLine(e);
                // После первого кадра мастер уже не нужен: человек мог всё установить
                return started ? Fine : NoWindow;
            }
        }

        /// <summary>Второй щелчок по установщику показывает уже открытое окно</summary>
        static void ShowOther()
        {
            var me = Process.GetCurrentProcess();
            foreach (var p in Process.GetProcessesByName(me.ProcessName))
            {
                if (p.Id == me.Id || p.MainWindowHandle == IntPtr.Zero) continue;
                ShowWindow(p.MainWindowHandle, 9);
                SetForegroundWindow(p.MainWindowHandle);
            }
        }

        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
    }
}
