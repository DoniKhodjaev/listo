using System;
using System.IO;
using System.Reflection;
using System.Windows.Media;

namespace Listo.Setup
{
    /// <summary>Цвета и шрифт сайта. Значения те же, что в src/ui/tokens.css и src/landing/landing.css.</summary>
    sealed class Look
    {
        public readonly bool Dark;
        public readonly Brush Page, Box, Edge, Ink, Ink2, Ink3, Accent, AccentPress, AccentInk, Fill, Fill2, Line, Focus, Bad, BadPress, Track, Flap, Shade;

        public Look(bool dark)
        {
            Dark = dark;
            Page = Paint(dark ? 0x000000 : 0xffffff);
            Box = Paint(dark ? 0x1c1c1e : 0xf5f5f7);
            Edge = dark ? Paint(0xffffff, 0.17) : Paint(0x000000, 0.11);
            Ink = Paint(dark ? 0xf5f5f7 : 0x1d1d1f);
            Ink2 = Paint(dark ? 0xc3c3c8 : 0x515154);
            Ink3 = Paint(dark ? 0xacacb3 : 0x646469);
            Accent = Paint(dark ? 0x0a74e6 : 0x0071e3);
            AccentPress = Paint(dark ? 0x0866cc : 0x0062c6);
            AccentInk = Paint(dark ? 0x5cadff : 0x0062c4);
            Fill = Paint(0x767680, dark ? 0.27 : 0.13);
            Fill2 = Paint(0x767680, dark ? 0.42 : 0.22);
            Line = dark ? Paint(0x8c8c94, 0.27) : Paint(0x3c3c43, 0.15);
            Focus = Paint(dark ? 0x5cadff : 0x0062c4, 0.75);
            Bad = Paint(dark ? 0xd70015 : 0xc9000f);
            BadPress = Paint(dark ? 0xb80012 : 0xa8000c);
            Track = Paint(dark ? 0x2c2c2e : 0xe3e3e8);
            Flap = Paint(0x9cc9ff);
            Shade = Paint(dark ? 0x000000 : 0xffffff);
        }

        public static Brush Paint(int rgb, double alpha = 1)
        {
            var b = new SolidColorBrush(Color.FromArgb((byte)Math.Round(alpha * 255), (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb));
            b.Freeze();
            return b;
        }

        static FontFamily font;

        /// <summary>Шрифт лежит внутри программы, а Windows умеет брать его только из папки: кладём рядом с собой.</summary>
        public static FontFamily Font
        {
            get
            {
                if (font != null) return font;
                try
                {
                    var own = Assembly.GetExecutingAssembly();
                    string dir = Path.Combine(Path.GetDirectoryName(own.Location), "fonts");
                    Directory.CreateDirectory(dir);
                    foreach (var name in own.GetManifestResourceNames())
                    {
                        if (!name.EndsWith(".ttf", StringComparison.Ordinal)) continue;
                        string file = Path.Combine(dir, name);
                        if (File.Exists(file)) continue;
                        using (var from = own.GetManifestResourceStream(name))
                        using (var to = File.Create(file)) from.CopyTo(to);
                    }
                    font = new FontFamily(new Uri(dir + "\\"), "./#Listo Text, Segoe UI");
                }
                catch (Exception)
                {
                    font = new FontFamily("Segoe UI");
                }
                return font;
            }
        }
    }
}
