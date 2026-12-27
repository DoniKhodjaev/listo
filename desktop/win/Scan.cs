// Сканеры, у которых есть драйвер Windows. Сама программа говорить с ним не умеет, поэтому рядом лежит этот помощник.
// Отвечает строками, слова в них разделены табуляцией:
//   ListoScan list                                                       device <номер> <имя>
//   ListoScan can <номер>                                                source <откуда> <ширина, мм> <высота, мм> <разрешения через запятую>
//   ListoScan scan <номер> <откуда> <цвет> <точек> <ширина> <высота> <папка>   page <файл>
// Ошибка приходит строкой error <что случилось>, а код выхода тогда 1.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Scan
{
    // Номера свойств из wiadef.h
    const int BedWidth = 3074, BedHeight = 3075, SheetWidth = 3076, SheetHeight = 3077, SheetSide = 3078, Abilities = 3086, State = 3087, From = 3088, Pages = 3096;
    const int Intent = 6146, DpiX = 6147, DpiY = 6148, Left = 6149, Top = 6150, Width = 6151, Height = 6152;
    const int Feeder = 1, Flatbed = 2, Duplex = 4;
    const string Bmp = "{B96B3CAB-0728-11D3-9D7B-0000F81EF32E}", Tiff = "{B96B3CB1-0728-11D3-9D7B-0000F81EF32E}";
    static readonly int[] Usual = { 150, 200, 300, 600 };
    static readonly CultureInfo Plain = CultureInfo.InvariantCulture;

    [STAThread]
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (args[0] == "list") List();
            else if (args[0] == "can") Can(Connect(args[1]));
            else if (args[0] == "scan") Shoot(Connect(args[1]), args[2], args[3] == "gray", int.Parse(args[4]), double.Parse(args[5], Plain), double.Parse(args[6], Plain), args[7]);
            return 0;
        }
        catch (COMException e)
        {
            Say("error", Reason(e.ErrorCode));
        }
        catch (Exception e)
        {
            Say("error", e.GetType().Name);
        }
        return 1;
    }

    static void Say(params string[] words)
    {
        Console.Out.WriteLine(string.Join("\t", words.Select(w => w.Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' '))));
        Console.Out.Flush();
    }

    /// <summary>Что случилось, одним словом. Остальное называем номером: по нему ошибку можно найти</summary>
    static string Reason(int code)
    {
        switch ((uint)code)
        {
            case 0x80210003: return "empty";
            case 0x80210002: case 0x80210004: case 0x80210020: return "jam";
            case 0x80210016: return "open";
            case 0x80210006: case 0x80210007: case 0x8021000D: return "busy";
            // Выключен, отсоединён, не отвечает, просит подойти к нему
            case 0x80210005: case 0x80210008: case 0x8021000A: case 0x80210015: case 0x80070490: case 0x800706BA: return "silent";
            default: return "0x" + code.ToString("X8");
        }
    }

    static void List()
    {
        dynamic manager;
        // В Windows Server этой службы может не быть совсем
        try { manager = Devices.Manager(); } catch (COMException) { return; }
        foreach (dynamic info in manager.DeviceInfos)
            // 1 — сканер, 2 и 3 — камеры
            if ((int)info.Type == 1) Say("device", (string)info.DeviceID, Convert.ToString(info.Properties["Name"].Value));
    }

    static dynamic Connect(string id)
    {
        foreach (dynamic info in ((dynamic)Devices.Manager()).DeviceInfos)
            if ((string)info.DeviceID == id) return info.Connect();
        throw new COMException("", unchecked((int)0x80210015));
    }

    /* ---------- Свойства ---------- */

    static dynamic Find(dynamic owner, int id)
    {
        string name = id.ToString(Plain);
        return (bool)owner.Properties.Exists(name) ? owner.Properties[name] : null;
    }

    static int Get(dynamic owner, int id, int other)
    {
        dynamic p = Find(owner, id);
        if (p == null) return other;
        try { return Convert.ToInt32(p.Value); } catch (COMException) { return other; }
    }

    /// <summary>Драйвер не примет числа вне своих границ, поэтому берём ближайшее из тех, что он знает</summary>
    static void Set(dynamic owner, int id, int value)
    {
        dynamic p = Find(owner, id);
        if (p == null || (bool)p.IsReadOnly) return;
        int kind = (int)p.SubType;
        if (kind == 1) value = Math.Max((int)p.SubTypeMin, Math.Min((int)p.SubTypeMax, value));
        if (kind == 2)
        {
            int[] list = Values(p);
            if (list.Length > 0) value = list.OrderBy(v => Math.Abs(v - value)).First();
        }
        try { p.Value = value; } catch (COMException) { } catch (ArgumentException) { }
    }

    static int[] Values(dynamic p)
    {
        var list = new List<int>();
        foreach (object v in p.SubTypeValues) list.Add(Convert.ToInt32(v));
        return list.ToArray();
    }

    static string Resolutions(dynamic item)
    {
        dynamic p = Find(item, DpiX);
        int kind = p == null ? 0 : (int)p.SubType;
        int[] known = kind == 2 ? Values(p) : new int[0];
        int[] fit = kind == 1 ? Usual.Where(n => n >= (int)p.SubTypeMin && n <= (int)p.SubTypeMax).ToArray() : kind == 2 ? Usual.Where(known.Contains).ToArray() : new int[0];
        if (fit.Length == 0) fit = known.Length > 0 ? known.OrderBy(n => n).Reverse().Take(3).Reverse().ToArray() : new[] { 300 };
        return string.Join(",", fit);
    }

    /* ---------- Что умеет и как снимает ---------- */

    static void Can(dynamic device)
    {
        dynamic item = device.Items[1];
        int can = Get(device, Abilities, 0);
        string dpi = Resolutions(item);
        // Размеры драйвер называет в тысячных долях дюйма, а молчит о них чаще всего обычный планшет под A4
        Func<int, int, string> mm = (id, other) => (Math.Round(Get(device, id, 0) > 0 ? Get(device, id, 0) * 0.254 : other * 10) / 10).ToString(Plain);
        if ((can & Flatbed) != 0 || (can & Feeder) == 0) Say("source", "glass", mm(BedWidth, 216), mm(BedHeight, 297), dpi);
        if ((can & Feeder) == 0) return;
        Say("source", "tray", mm(SheetWidth, 216), mm(SheetHeight, 356), dpi);
        if ((can & Duplex) != 0) Say("source", "both", mm(SheetWidth, 216), mm(SheetHeight, 356), dpi);
    }

    static void Shoot(dynamic device, string from, bool gray, int dpi, double width, double height, string folder)
    {
        dynamic item = device.Items[1];
        bool tray = from != "glass";
        Set(device, From, from == "both" ? Feeder | Duplex : tray ? Feeder : Flatbed);
        // По странице за раз. Кому одной стороны мало, тот сам говорит, что считает парами: тогда обе придут одним файлом
        dynamic pages = tray ? Find(device, Pages) : null;
        bool pairs = pages != null && (int)pages.SubType == 1 && (int)pages.SubTypeStep == 2;
        if (tray) Set(device, Pages, pairs ? 2 : 1);
        // Сначала вид снимка: вместе с ним драйвер меняет и разрешение
        Set(item, Intent, gray ? 2 : 1);
        Set(item, DpiX, dpi);
        Set(item, DpiY, dpi);
        dpi = Get(item, DpiX, dpi);
        Place(device, item, tray, dpi, width, height);

        for (int n = 0, given = 0; ;)
        {
            dynamic image;
            try
            {
                image = item.Transfer(pairs ? Tiff : Bmp);
            }
            catch (COMException e)
            {
                string why = Reason(e.ErrorCode);
                // Лампа греется или сканер дочитывает прошлый лист: подождём до минуты
                if (why == "busy" && n++ < 30)
                {
                    Thread.Sleep(Devices.Pause);
                    continue;
                }
                // Листы кончились. Не каждый драйвер говорит это прямо, тогда верим самому лотку
                if (tray && given > 0 && (why == "empty" || (why.StartsWith("0x") && (Get(device, State, 1) & 1) == 0))) return;
                throw;
            }
            n = 0;
            given += Save(image, folder, given, dpi);
            if (!tray) return;
        }
    }

    /// <summary>Какую часть стекла или листа снимать: размеры в точках</summary>
    static void Place(dynamic device, dynamic item, bool tray, int dpi, double width, double height)
    {
        Set(item, Left, 0);
        Set(item, Top, 0);
        if (width <= 0 || height <= 0) return;
        int w = (int)Math.Round(width / 25.4 * dpi), all = Get(device, tray ? SheetWidth : BedWidth, 0) * dpi / 1000;
        Set(item, Width, w);
        Set(item, Height, (int)Math.Round(height / 25.4 * dpi));
        // Лоток ставит лист по левому краю, посередине или по правому
        int side = tray ? Get(device, SheetSide, 0) : 0;
        if (side > 0 && all > w) Set(item, Left, side == 1 ? (all - w) / 2 : all - w);
    }

    /// <summary>Драйвер отдаёт снимок без сжатия, в сто мегабайт. Дальше он идёт как JPEG</summary>
    static int Save(dynamic image, string folder, int given, int dpi)
    {
        string raw = Path.Combine(folder, "raw" + given);
        image.SaveFile(raw);
        int count;
        using (var all = Image.FromFile(raw))
        {
            count = all.GetFrameCount(new FrameDimension(all.FrameDimensionsList[0]));
            for (int i = 0; i < count; i++)
            {
                all.SelectActiveFrame(new FrameDimension(all.FrameDimensionsList[0]), i);
                string file = Path.Combine(folder, (given + i + 1).ToString("000") + ".jpg");
                using (var page = new Bitmap(all))
                using (var how = new EncoderParameters(1))
                {
                    page.SetResolution(dpi, dpi);
                    how.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 90L);
                    page.Save(file, ImageCodecInfo.GetImageEncoders().First(c => c.MimeType == "image/jpeg"), how);
                }
                Say("page", file);
            }
        }
        File.Delete(raw);
        return count;
    }
}
