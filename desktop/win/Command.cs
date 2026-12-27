// Команда listo в терминале Windows. Listo.exe рисует окна, а таким программам консоль не видна: ни вывести текст, ни услышать Ctrl+C.
// Поэтому её запускает этот помощник. Слова он передаёт ровно так, как их написали, а её вывод показывает на экране.
//   listo <слова>              Listo.exe -- <слова>
//   listo, listo договор.pdf   обычное окно: Listo.exe договор.pdf
//   listo --path add [папка]   прописать эту папку в PATH человека, чтобы команда находилась из любой другой, а прежнюю убрать
//   listo --path remove        убрать её оттуда
//   listo --path state         там ли она: код выхода 0 или 1
// LISTO_SCREEN=out,err,120 говорит программе, что её вывод и ошибки видит человек, а в строку входит 120 знаков
using Microsoft.Win32;
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Command
{
    const int Output = -11, Errors = -12, Stopped = 130;
    static readonly string Here = Path.GetDirectoryName(typeof(Command).Assembly.Location);
    /// <summary>Windows держит адрес обработчика, но не сам объект: без этой ссылки его убрал бы сборщик мусора</summary>
    static readonly Hear Ears = Stop;
    static Process program;
    static volatile bool stopped;

    static int Main(string[] args)
    {
        if (args.Length > 1 && args[0] == "--path") return Search(args[1], args.Length > 2 ? args[2] : null);
        // Проверки запускают несобранную программу: у неё другой адрес
        string own = Environment.GetEnvironmentVariable("LISTO_PROGRAM") ?? "\"" + Path.Combine(Path.GetDirectoryName(Here), "Listo.exe") + "\"";
        int cut = After(own);
        string file = own.Substring(0, cut).Trim('"'), before = own.Substring(cut), words = Words(Environment.CommandLine);
        if (args.All(Opens))
        {
            // Окно живёт дольше команды. Через оболочку Windows оно не получает её вывода, и тот, кто его читает, не ждёт, пока окно закроют
            Process.Start(new ProcessStartInfo(file, before + " " + words) { UseShellExecute = true });
            return 0;
        }
        var start = new ProcessStartInfo(file, before + " -- " + words)
        {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true,
        };
        bool sees = Screen(Output), hears = Screen(Errors);
        if (!start.EnvironmentVariables.ContainsKey("LISTO_SCREEN")) start.EnvironmentVariables["LISTO_SCREEN"] = (sees ? "out," : "") + (hears ? "err," : "") + (sees || hears ? Console.WindowWidth : 0);
        try
        {
            program = Process.Start(start);
        }
        catch (Win32Exception e)
        {
            Console.Error.WriteLine(start.FileName + ": " + e.Message);
            return 1;
        }
        Bind(program);
        SetConsoleCtrlHandler(Ears, true);
        // До нулевого байта в начале идёт то, что Electron печатает сам
        var said = new Thread(() => Pass(program.StandardOutput.BaseStream, Output, true));
        var warned = new Thread(() => Pass(program.StandardError.BaseStream, Errors, false));
        said.Start();
        warned.Start();
        // Срока здесь нет: тот, кто читает наш вывод, может делать это сколько угодно долго
        said.Join();
        warned.Join();
        program.WaitForExit();
        return stopped ? Stopped : program.ExitCode;
    }

    /// <summary>Не команда, а документ: в именах команд нет ни точек, ни косых черт. То же правило для macOS и Linux в desktop/start.mjs</summary>
    static bool Opens(string word)
    {
        return word.IndexOfAny(new[] { '.', '/', '\\' }) >= 0 && File.Exists(word);
    }

    /// <summary>Где кончается первое слово: правило у Windows такое же, до пробела или до закрывающей кавычки</summary>
    static int After(string line)
    {
        bool quoted = false;
        int i = 0;
        for (; i < line.Length && (quoted || line[i] != ' ' && line[i] != '\t'); i++) if (line[i] == '"') quoted = !quoted;
        return i;
    }

    /// <summary>Всё, что написано после имени самой команды, вместе с кавычками</summary>
    static string Words(string line)
    {
        return line.Substring(After(line)).TrimStart(' ', '\t');
    }

    /* ---------- Экран ---------- */

    static bool Screen(int which)
    {
        uint mode;
        return GetConsoleMode(GetStdHandle(which), out mode);
    }

    /// <summary>На экран текст идёт буквами, поэтому русские имена видны в любой консоли, а в файл и в другую программу байт в байт</summary>
    static void Pass(Stream from, int which, bool noise)
    {
        IntPtr to = GetStdHandle(which);
        Stream file = Screen(which) ? null : which == Output ? Console.OpenStandardOutput() : Console.OpenStandardError();
        Decoder letters = new UTF8Encoding(false).GetDecoder();
        var bytes = new byte[32768];
        var text = new char[bytes.Length + 1];
        for (int n; (n = from.Read(bytes, 0, bytes.Length)) > 0;)
        {
            int start = 0;
            if (noise)
            {
                start = Array.IndexOf(bytes, (byte)0, 0, n) + 1;
                if (start == 0) continue;
                noise = false;
            }
            if (file == null)
            {
                int count = letters.GetChars(bytes, start, n - start, text, 0), done;
                for (int i = 0; i < count; i += done)
                {
                    var part = new string(text, i, Math.Min(count - i, 8000));
                    if (!WriteConsole(to, part, part.Length, out done, IntPtr.Zero) || done == 0) break;
                }
                continue;
            }
            try
            {
                file.Write(bytes, start, n - start);
                file.Flush();
            }
            catch (IOException)
            {
                // Тот, кто читал вывод, уже закрылся. Работу это не отменяет: дочитываем, чтобы программа не ждала
                file = Stream.Null;
            }
        }
    }

    /* ---------- Прервать ---------- */

    /// <summary>Ctrl+C или закрыли консоль. Программа успевает убрать недописанный файл, но больше двух секунд её не ждём</summary>
    static bool Stop(uint what)
    {
        stopped = true;
        try
        {
            uint id = (uint)program.Id;
            bool asked = false;
            EnumWindows((window, _) =>
            {
                uint owner;
                var kind = new StringBuilder(64);
                GetWindowThreadProcessId(window, out owner);
                if (owner == id && GetClassName(window, kind, 64) > 0 && kind.ToString() == "Chrome_WidgetWin_1") asked |= PostMessage(window, 0x10, IntPtr.Zero, IntPtr.Zero);
                return true;
            }, IntPtr.Zero);
            if (!asked || !program.WaitForExit(2000)) program.Kill();
        }
        catch (InvalidOperationException) { }
        catch (Win32Exception) { }
        return true;
    }

    /// <summary>Если снимут самого помощника, программа не должна работать дальше одна. Окно, которое она открыла, это не касается</summary>
    static void Bind(Process p)
    {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        var rules = new Rules { Flags = 0x2000 | 0x1000 };
        if (SetInformationJobObject(job, 9, ref rules, Marshal.SizeOf(rules))) AssignProcessToJobObject(job, p.Handle);
    }

    /* ---------- PATH ---------- */

    /// <param name="old">Где программа лежала раньше</param>
    static int Search(string what, string old)
    {
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(Environment.GetEnvironmentVariable("LISTO_KEY") ?? "Environment"))
        {
            string now = key.GetValue("Path", "", RegistryValueOptions.DoNotExpandEnvironmentNames) as string ?? "";
            if (what == "state") return Has(now, Here) ? 0 : 1;
            // Чужие папки остаются точно такими, как были, и %USERPROFILE% в них тоже
            string next = what == "remove" ? Without(now, Here) : old != null ? Without(now, old) : now;
            if (what == "add" && !Has(next, Here)) next = (next == "" ? "" : next.TrimEnd(';') + ";") + Here;
            if (next == now) return 0;
            RegistryValueKind kind = key.GetValueNames().Contains("Path", StringComparer.OrdinalIgnoreCase) ? key.GetValueKind("Path") : RegistryValueKind.ExpandString;
            if (next != "") key.SetValue("Path", next, kind);
            else key.DeleteValue("Path", false);
        }
        // Проводник узнаёт о переменной сразу, и новые терминалы открываются уже с ней
        IntPtr answer;
        SendMessageTimeout((IntPtr)0xffff, 0x1a, IntPtr.Zero, "Environment", 2, 2000, out answer);
        return 0;
    }

    static bool Has(string path, string folder)
    {
        return path.Split(';').Any(x => Same(x, folder));
    }

    static string Without(string path, string folder)
    {
        return string.Join(";", path.Split(';').Where(x => !Same(x, folder)));
    }

    static bool Same(string one, string other)
    {
        return string.Equals(Environment.ExpandEnvironmentVariables(one.Trim().Trim('"')).TrimEnd('\\'), other.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
    }

    /* ---------- Windows ---------- */

    delegate bool Hear(uint what);
    delegate bool See(IntPtr window, IntPtr extra);

    /// <summary>JOBOBJECT_EXTENDED_LIMIT_INFORMATION: нужны только флаги, остальное нули</summary>
    [StructLayout(LayoutKind.Sequential)]
    struct Rules
    {
        public long Time, JobTime;
        public uint Flags;
        public UIntPtr Least, Most;
        public uint Count;
        public UIntPtr Affinity;
        public uint Priority, Schedule;
        public ulong Reads, Writes, Others, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr Memory, JobMemory, Peak, JobPeak;
    }

    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern bool GetConsoleMode(IntPtr handle, out uint mode);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool WriteConsole(IntPtr handle, string text, int count, out int done, IntPtr reserved);
    [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(Hear handler, bool add);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr rights, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int what, ref Rules rules, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("user32.dll")] static extern bool EnumWindows(See see, IntPtr extra);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint what, IntPtr w, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint what, IntPtr w, string l, uint how, uint ms, out IntPtr answer);
}
