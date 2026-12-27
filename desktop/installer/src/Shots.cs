using System;
using System.Collections.Generic;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Listo.Setup
{
    /// <summary>
    /// ListoSetup.exe shots папка [масштаб] [версия] [языки через запятую]: рисует все страницы окна в картинки, на экран ничего не выводит.
    /// С пустой версией её нет в заголовке: такие картинки не стареют.
    /// Возвращает 1, если какой-то текст не поместился.
    /// </summary>
    static class Shots
    {
        sealed class Shot
        {
            public string Name;
            public bool Remove, Update, Languages;
            public Page Page;
            public Installed Before;
            public double Part;
            public Func<Words, string> Title, Why;
            /// <summary>Включён переключатель, а на странице ошибки: повреждён сам файл</summary>
            public bool On;
        }

        public static int Make(string[] args)
        {
            string dir = Path.GetFullPath(args[1]);
            double scale = args.Length > 2 ? double.Parse(args[2], System.Globalization.CultureInfo.InvariantCulture) : 1;
            string version = args.Length > 3 ? args[3] : "1.1.0";
            Directory.CreateDirectory(dir);
            Motion.On = false;
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false)) { AutoFlush = true });
            Func<string, bool, Installed> was = (v, former) => new Installed { Folder = @"C:\Users\Anna\AppData\Local\Programs\" + (former ? "Ottisk" : "Listo"), Version = v, Former = former, Shortcut = true };
            var all = new List<Shot>
            {
                new Shot { Name = "ask", Page = Page.Ask },
                new Shot { Name = "languages", Page = Page.Ask, Languages = true },
                new Shot { Name = "ask-renamed", Page = Page.Ask, Before = was("1.0.0", true) },
                new Shot { Name = "ask-update", Page = Page.Ask, Before = was("1.0.9", false) },
                new Shot { Name = "ask-same", Page = Page.Ask, Before = was("1.1.0", false) },
                new Shot { Name = "ask-newer", Page = Page.Ask, Before = was("1.2.0", false) },
                new Shot { Name = "options", Page = Page.Options },
                new Shot { Name = "running", Page = Page.Running, Before = was("1.0.9", false) },
                new Shot { Name = "running-former", Page = Page.Running, Before = was("1.0.0", true) },
                new Shot { Name = "work-3", Page = Page.Work, Part = 0.03 },
                new Shot { Name = "work-43", Page = Page.Work, Part = 0.43 },
                new Shot { Name = "work-96", Page = Page.Work, Part = 0.96 },
                new Shot { Name = "done", Page = Page.Done },
                new Shot { Name = "failed-space", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.NoSpace("C:", w.Size(312L << 20), w.Size(1150L << 20)) },
                new Shot { Name = "failed-code", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.Stopped(2) },
                new Shot { Name = "failed-permission", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.NoPermission },
                new Shot { Name = "failed-folder", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.NoWriting(@"C:\Program Files\Listo") },
                new Shot { Name = "failed-broken", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.Broken, On = true },
                new Shot { Name = "failed-busy", Page = Page.Failed, Title = w => w.NotInstalled, Why = w => w.Busy },
                new Shot { Name = "update-wait", Update = true, Page = Page.Work, Before = was("1.0.9", false) },
                new Shot { Name = "update-work", Update = true, Page = Page.Work, Before = was("1.0.9", false), Part = 0.62 },
                new Shot { Name = "update-done", Update = true, Page = Page.Done, Before = was("1.0.9", false) },
                new Shot { Name = "update-permission", Update = true, Page = Page.Failed, Before = was("1.0.9", false), Title = w => w.NotUpdated, Why = w => w.NoPermissionForAll },
                new Shot { Name = "remove-ask", Remove = true, Page = Page.AskRemove },
                new Shot { Name = "remove-ask-data", Remove = true, Page = Page.AskRemove, On = true },
                new Shot { Name = "remove-work", Remove = true, Page = Page.Work, Part = 0.4 },
                new Shot { Name = "removed", Remove = true, Page = Page.Removed },
                new Shot { Name = "removed-data", Remove = true, Page = Page.Removed, On = true },
                new Shot { Name = "remove-failed", Remove = true, Page = Page.Failed, Title = w => w.NotRemoved, Why = w => w.Left(@"C:\Users\Anna\AppData\Local\Programs\Listo") },
            };
            int tight = 0;
            foreach (string lang in args.Length > 4 ? args[4].Split(',') : new[] { "ru", "en", "es", "de", "fr", "pt" })
                foreach (bool dark in new[] { false, true })
                    foreach (var s in all)
                    {
                        var given = new Given(new[] { s.Remove ? "remove" : "install", "--name", "Listo", "--version", version, "--size", "441516", "--site", "https://example.com", "--folder", s.Remove ? was("", false).Folder : "", s.Update ? "--update" : "" });
                        var face = new Face(given, new Look(dark), lang, s.Before);
                        face.Pose(s.Page, s.Part, s.Title == null ? "" : s.Title(face.Words), s.Why == null ? "" : s.Why(face.Words), s.On);
                        if (s.Languages) face.Languages();
                        string name = lang + "-" + (dark ? "dark" : "light") + "-" + s.Name;
                        tight += Save(face, Path.Combine(dir, name + ".png"), scale, name);
                    }
            return tight > 0 ? 1 : 0;
        }

        static int Save(Face face, string file, double scale, string name)
        {
            var size = new Size(face.Width, face.Height);
            face.Measure(size);
            face.Arrange(new Rect(size));
            face.UpdateLayout();
            // Очередь пустеет раньше снимка: в ней лежит фокус и привязки
            face.Dispatcher.Invoke(DispatcherPriority.Loaded, new Action(() => { }));
            var target = new RenderTargetBitmap((int)Math.Round(face.Width * scale), (int)Math.Round(face.Height * scale), 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            target.Render(face);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(target));
            using (var to = File.Create(file)) png.Save(to);
            int tight = 0;
            Look(face, face, name, ref tight);
            return tight;
        }

        /// <summary>Каждый текст и кнопка целиком внутри окна и не заходят на соседей снизу</summary>
        static void Look(Face face, DependencyObject from, string name, ref int tight)
        {
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(from); i++)
            {
                var child = VisualTreeHelper.GetChild(from, i) as FrameworkElement;
                if (child == null) continue;
                if (child is TextBlock || child is Control)
                {
                    var box = child.TransformToAncestor(face).TransformBounds(new Rect(child.RenderSize));
                    bool inside = box.Left >= Face.Around + 8 || child is Caption;
                    inside = inside && box.Right <= Face.Around + Face.Wide + 1 && box.Bottom <= Face.Around + Face.Tall - 20 && box.Top >= Face.Around;
                    var text = child as TextBlock;
                    if (text != null && text.DesiredSize.Width > text.RenderSize.Width + text.Margin.Left + text.Margin.Right + 1) inside = false;
                    if (!inside) { tight++; Console.WriteLine("не помещается: " + name + ": " + (text == null ? Convert.ToString(((ContentControl)child).Content) : text.Text) + " " + box); }
                }
                Look(face, child, name, ref tight);
            }
        }
    }
}
