using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

/// <summary>
/// Сканер, которого нет: те же имена и те же ответы, что у библиотеки Windows (WIA). Помощник desktop/win/Scan.cs разницы не видит.
/// Нрав сканера задаёт переменная LISTO_FAKE: tray=3 листа в лотке, duplex, pairs, center, jam=2, warm=2, mumbles, list.
/// </summary>
static class Devices
{
    public const int Pause = 5;
    public static object Manager() { return new FakeManager(); }
    public static string[] Nature { get { return (Environment.GetEnvironmentVariable("LISTO_FAKE") ?? "").Split(' '); } }
    public static bool Has(string what) { return Nature.Any(w => w.Split('=')[0] == what); }
    public static int Number(string what) { string w = Nature.FirstOrDefault(x => x.StartsWith(what + "=")); return w == null ? -1 : int.Parse(w.Split('=')[1]); }
    public static void Tell(string line)
    {
        string log = Environment.GetEnvironmentVariable("LISTO_FAKE_LOG");
        if (log != null) File.AppendAllText(log, line + "\n");
    }
}

public class FakeManager
{
    public FakeInfo[] DeviceInfos { get { return new[] { new FakeInfo(2, "cam", "Камера"), new FakeInfo(1, @"{6BDD1FC6}\0001", "Проба ScanJet 3000\tUSB") }; } }
}

public class FakeInfo
{
    readonly string name;
    public FakeInfo(int type, string id, string name) { Type = type; DeviceID = id; this.name = name; }
    public int Type { get; private set; }
    public string DeviceID { get; private set; }
    public FakeBag Properties { get { return new FakeBag(new FakeProperty("Name", name)); } }
    public FakeDevice Connect() { return new FakeDevice(); }
}

public class FakeBag : IEnumerable
{
    readonly List<FakeProperty> all;
    public FakeBag(params FakeProperty[] list) { all = list.ToList(); }
    public bool Exists(object name) { return all.Any(p => p.Name == (string)name); }
    public FakeProperty this[object name] { get { return all.First(p => p.Name == (string)name); } }
    public IEnumerator GetEnumerator() { return all.GetEnumerator(); }
    public int Number(int id) { return Convert.ToInt32(this[id.ToString()].Value); }
}

public class FakeProperty
{
    object value;
    public FakeProperty(string name, object value) { Name = name; this.value = value; }
    public FakeProperty(int id, int value, int min, int max, int step = 1) { Name = id.ToString(); this.value = value; SubType = 1; SubTypeMin = min; SubTypeMax = max; SubTypeStep = step; }
    public FakeProperty(int id, int value, int[] list) { Name = id.ToString(); this.value = value; SubType = 2; SubTypeValues = list; }
    public FakeProperty(int id, int value, bool only) { Name = id.ToString(); this.value = value; IsReadOnly = only; }
    public string Name { get; private set; }
    public bool IsReadOnly { get; private set; }
    public int SubType { get; private set; }
    public int SubTypeMin { get; private set; }
    public int SubTypeMax { get; private set; }
    public int SubTypeStep { get; private set; }
    public int[] SubTypeValues { get; private set; }
    public object Value
    {
        get { return value; }
        set
        {
            int n = Convert.ToInt32(value);
            if (IsReadOnly) throw new COMException("", unchecked((int)0x80070005));
            // Настоящий драйвер на чужое число отвечает так же
            if (SubType == 1 && (n < SubTypeMin || n > SubTypeMax || (n - SubTypeMin) % SubTypeStep != 0)) throw new ArgumentException("Value does not fall within the expected range.");
            if (SubType == 2 && !SubTypeValues.Contains(n)) throw new ArgumentException("Value does not fall within the expected range.");
            this.value = value;
        }
    }
}

public class FakeDevice
{
    public readonly bool Tray = Devices.Has("tray"), Pairs = Devices.Has("pairs");
    public int Sheets = Math.Max(0, Devices.Number("tray"));
    public FakeDevice()
    {
        var list = new List<FakeProperty> { new FakeProperty(3074, 8500, true), new FakeProperty(3075, 11690, true), new FakeProperty(3086, 2 | (Tray ? 1 : 0) | (Devices.Has("duplex") ? 4 : 0), true) };
        if (Tray)
        {
            list.Add(new FakeProperty(3076, 8500, true));
            list.Add(new FakeProperty(3077, 14000, true));
            list.Add(new FakeProperty(3078, Devices.Has("center") ? 1 : 0, true));
            list.Add(new FakeProperty(3087, 1, false));
            list.Add(new FakeProperty(3088, 2, false));
            list.Add(Pairs ? new FakeProperty(3096, 0, 0, 100, 2) : new FakeProperty(3096, 0, 0, 100));
        }
        Properties = new FakeBag(list.ToArray());
        Items = new FakeItems(this);
    }
    public FakeBag Properties { get; private set; }
    public FakeItems Items { get; private set; }
}

public class FakeItems
{
    readonly FakeItem item;
    public FakeItems(FakeDevice d) { item = new FakeItem(d); }
    public FakeItem this[int n] { get { if (n != 1) throw new ArgumentException(); return item; } }
}

public class FakeItem
{
    readonly FakeDevice device;
    int warm = Devices.Number("warm"), sides, given;
    public FakeItem(FakeDevice d)
    {
        device = d;
        FakeProperty dpi = Devices.Has("list") ? new FakeProperty(6147, 100, new[] { 100, 240, 300 }) : new FakeProperty(6147, 100, 75, 1200);
        FakeProperty dpiY = Devices.Has("list") ? new FakeProperty(6148, 100, new[] { 100, 240, 300 }) : new FakeProperty(6148, 100, 75, 1200);
        Properties = new FakeBag(new FakeProperty(6146, 0, false), dpi, dpiY, new FakeProperty(6149, 0, 0, 5000), new FakeProperty(6150, 0, 0, 5000), new FakeProperty(6151, 850, 1, 5100), new FakeProperty(6152, 1100, 1, 7014));
    }
    public FakeBag Properties { get; private set; }

    public FakeImage Transfer(string format)
    {
        if (warm-- > 0) throw new COMException("", unchecked((int)0x80210007));
        int from = device.Tray ? device.Properties.Number(3088) : 2, pages = device.Tray ? device.Properties.Number(3096) : 1;
        bool tray = (from & 1) != 0, both = (from & 4) != 0;
        if (tray)
        {
            if (Devices.Number("jam") == given) throw new COMException("", unchecked((int)0x80210002));
            if (device.Sheets == 0)
            {
                // Кончились листы: кто говорит об этом прямо, а кто мычит и гасит лампочку «готов»
                if (!Devices.Has("mumbles")) throw new COMException("", unchecked((int)0x80210003));
                device.Properties["3087"].Value = 0;
                throw new COMException("", unchecked((int)0x80004005));
            }
        }
        Devices.Tell(string.Join(" ", new[] { from, pages }.Concat(new[] { 6146, 6147, 6148, 6149, 6150, 6151, 6152 }.Select(Properties.Number))));
        int frames = tray && both && device.Pairs ? 2 : 1;
        sides += frames;
        if (tray && (!both || device.Pairs || sides % 2 == 0)) device.Sheets--;
        given += frames;
        return new FakeImage(Properties.Number(6151), Properties.Number(6152), given - frames + 1, frames, format.StartsWith("{B96B3CB1"));
    }
}

public class FakeImage
{
    readonly int w, h, first, frames;
    readonly bool tiff;
    public FakeImage(int w, int h, int first, int frames, bool tiff) { this.w = w; this.h = h; this.first = first; this.frames = frames; this.tiff = tiff; }

    /// <summary>На листе столько чёрных полос, какой он по счёту</summary>
    Bitmap Page(int number)
    {
        var b = new Bitmap(w, h, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(b))
        {
            g.Clear(Color.White);
            for (int i = 0; i < number; i++) g.FillRectangle(Brushes.Black, w / 10, h / 20 + i * h / 20, w / 2, h / 40);
        }
        return b;
    }

    public void SaveFile(string file)
    {
        if (File.Exists(file)) throw new COMException("", unchecked((int)0x80070050));
        using (Bitmap b = Page(first))
        {
            if (!tiff) { b.Save(file, ImageFormat.Bmp); return; }
            using (var how = new EncoderParameters(1))
            {
                how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.SaveFlag, (long)EncoderValue.MultiFrame);
                b.Save(file, ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/tiff"), how);
                how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.SaveFlag, (long)EncoderValue.FrameDimensionPage);
                for (int i = 1; i < frames; i++) using (Bitmap next = Page(first + i)) b.SaveAdd(next, how);
                how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.SaveFlag, (long)EncoderValue.Flush);
                b.SaveAdd(how);
            }
        }
    }
}
