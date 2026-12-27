using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace Listo.Setup
{
    enum Outcome { Done, NoPermission, Broken, Busy, Stopped }

    /// <summary>
    /// Тот же установщик, запущенный без своего окна. Он ничего не говорит о себе,
    /// поэтому ход работы виден по тому, сколько файлов уже легло на диск.
    /// </summary>
    sealed class Job
    {
        /// <summary>Сколько сделано, от 0 до 1. Назад не идёт.</summary>
        public double Part { get; private set; }
        /// <summary>Где на этом пути кончается уборка прежней версии, распаковка и копирование</summary>
        public const double Cleaned = 0.08, Unpacked = 0.76, Copied = 0.97;
        public int Code { get; private set; }

        readonly Given given;
        readonly string folder;
        readonly DateTime started = DateTime.UtcNow;
        readonly Stopwatch clock = Stopwatch.StartNew();
        long before, low = long.MaxValue;
        string work;
        Stopwatch tail;

        Job(Given given, string folder)
        {
            this.given = given;
            this.folder = folder;
        }

        string Program { get { return Path.Combine(folder, given.Name + ".exe"); } }

        public static Job Install(Given given, string folder, bool all, bool shortcut, string lang, Action<Outcome> ended)
        {
            var job = new Job(given, folder);
            // /D должен быть последним и без кавычек, даже если в пути есть пробелы: так его читает NSIS.
            // Ключ --asked говорит, что об открытой программе человека уже спросили: desktop/installer.nsh
            string line = "/S " + (all ? "/allusers" : "/currentuser") + " --asked" + (shortcut ? "" : " --no-desktop-shortcut")
                + (lang == null ? "" : " --lang=" + lang) + " /D=" + folder;
            job.Start(line, all, job.Installing, () =>
            {
                switch (job.Code)
                {
                    case 0: return File.Exists(job.Program) ? Outcome.Done : Outcome.Stopped;
                    case 3: return Outcome.Broken;
                    case 4: return Outcome.Busy;
                    default: return Outcome.Stopped;
                }
            }, ended);
            return job;
        }

        public static Job Remove(Given given, string folder, bool all, bool data, Action<Outcome> ended)
        {
            var job = new Job(given, folder) { before = Math.Max(1, Machine.Written(folder)) };
            string line = "/S " + (all ? "/allusers" : "/currentuser") + " --asked" + (data ? " --delete-app-data" : "") + " _?=" + folder;
            job.Start(line, false, job.Removing, () => job.Code != 0 ? Outcome.Stopped : Directory.Exists(folder) ? Outcome.Busy : Outcome.Done, ended);
            return job;
        }

        void Start(string line, bool admin, Action measure, Func<Outcome> outcome, Action<Outcome> ended)
        {
            new Thread(() =>
            {
                try
                {
                    // Прежнюю версию нельзя трогать, пока не ясно, что новая цела
                    if (given.Whole != null && !given.Whole.Result) { ended(Outcome.Broken); return; }
                    bool ask = admin && !Machine.Elevated();
                    var info = new ProcessStartInfo(given.Setup, line) { UseShellExecute = ask, WorkingDirectory = Path.GetTempPath() };
                    if (ask) info.Verb = "runas";
                    using (var p = Process.Start(info))
                    {
                        while (!p.WaitForExit(50)) measure();
                        Code = p.ExitCode;
                    }
                    ended(outcome());
                }
                catch (Win32Exception e)
                {
                    Code = e.NativeErrorCode;
                    // 1223: человек ответил «Нет» на вопрос Windows
                    ended(Code == 1223 ? Outcome.NoPermission : Outcome.Stopped);
                }
                catch (Exception)
                {
                    Code = -1;
                    ended(Outcome.Stopped);
                }
            }) { IsBackground = true }.Start();
        }

        void Reach(double part) { Part = Math.Max(Part, Math.Min(1, part)); }

        void Installing()
        {
            long full = Math.Max(1, given.Size), here = Machine.Written(folder);
            low = Math.Min(low, here);
            if (work == null) work = Unpacking();
            if (work == null)
            {
                // Архива ещё нет: установщик убирает прежнюю версию. Мерить нечего, но круг не стоит на месте.
                // Если установку подтвердил другой человек, его временную папку не видно, зато видна папка программы
                if (here - low > 1 << 20) Reach(Unpacked + (Copied - Unpacked) * Math.Min(1, here / (double)full));
                else Reach(Cleaned * (1 - Math.Exp(-clock.Elapsed.TotalSeconds / 4)));
                return;
            }
            // Архив весит вдвое меньше программы и достаётся быстро, поэтому ему отдана малая доля пути
            const double Taken = 0.16;
            long archive = Machine.OpenSize(Path.Combine(work, Archive)), open = Machine.Written(Path.Combine(work, "7z-out"));
            if (open == 0) Reach(Cleaned + (Taken - Cleaned) * Math.Min(1, archive / (double)Math.Max(1, given.Packed)));
            else if (open < full - (1 << 20)) Reach(Taken + (Unpacked - Taken) * open / full);
            else if (here < full - (1 << 20)) Reach(Unpacked + (Copied - Unpacked) * here / full);
            else
            {
                // Остались ярлыки, реестр и временные файлы. Их не измерить, поэтому круг медленно подходит к концу
                if (tail == null) tail = Stopwatch.StartNew();
                Reach(Copied + 0.028 * (1 - Math.Exp(-tail.Elapsed.TotalSeconds / 2)));
            }
        }

        const string Archive = "app-64.7z";

        /// <summary>Временная папка тихого установщика: NSIS называет их ns*.tmp, а архив программы лежит только в ней.</summary>
        string Unpacking()
        {
            foreach (string dir in Directory.GetDirectories(Path.GetTempPath(), "ns*.tmp"))
                if (Directory.GetCreationTimeUtc(dir) >= started && File.Exists(Path.Combine(dir, Archive))) return dir;
            return null;
        }

        void Removing()
        {
            double left = Math.Min(1, Machine.Written(folder) / (double)before);
            Reach((1 - left) * 0.98);
        }
    }

    /// <summary>Что окну сказал NSIS, когда запускал его.</summary>
    sealed class Given
    {
        public readonly bool Remove, Shots, ForAll;
        /// <summary>Обновление одной кнопкой из самой программы: спрашивать не о чем</summary>
        public readonly bool Update;
        public readonly string Setup, Guid, Name, Version, Folder, Site;
        /// <summary>Сколько места займут файлы программы</summary>
        public readonly long Size;
        /// <summary>Размер самого установщика: почти весь он и есть сжатая программа</summary>
        public readonly long Packed;
        /// <summary>Цел ли установщик. Считается, пока человек читает первую страницу.</summary>
        public readonly Task<bool> Whole;

        public Given(string[] args)
        {
            string mode = args.Length > 0 ? args[0] : "";
            Remove = mode == "remove";
            Shots = mode == "shots";
            Setup = After(args, "--setup") ?? "";
            Guid = After(args, "--guid") ?? "";
            Name = After(args, "--name") ?? "Listo";
            Version = After(args, "--version") ?? "";
            Folder = (After(args, "--folder") ?? "").TrimEnd('\\');
            Site = After(args, "--site") ?? "";
            ForAll = Array.IndexOf(args, "--all") > 0;
            Update = Array.IndexOf(args, "--update") > 0;
            long kb;
            Size = long.TryParse(After(args, "--size") ?? "", out kb) ? kb * 1024 : 0;
            Packed = File.Exists(Setup) ? new FileInfo(Setup).Length : 0;
            string hash = After(args, "--hash");
            if (!string.IsNullOrEmpty(hash)) Whole = Task.Run(() => Package.Whole(Setup, hash));
        }

        static string After(string[] args, string name)
        {
            int i = Array.IndexOf(args, name);
            return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
        }
    }

    /// <summary>
    /// Программа лежит внутри установщика одним сжатым файлом, и его отпечаток известен при сборке.
    /// NSIS умеет проверять себя и сам, но показывает при этом старую табличку, поэтому там проверка выключена.
    /// </summary>
    static class Package
    {
        // Первые байты любого архива 7z. Перед архивом NSIS пишет его длину
        static readonly byte[] Mark = { 0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C };

        public static bool Whole(string setup, string hash)
        {
            using (var file = new FileStream(setup, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 1 << 20, FileOptions.SequentialScan))
            {
                long at, length;
                if (!Find(file, out at, out length)) return false;
                file.Position = at;
                using (var sha = new SHA512Cng())
                {
                    var part = new byte[1 << 20];
                    while (length > 0)
                    {
                        int read = file.Read(part, 0, (int)Math.Min(part.Length, length));
                        if (read == 0) return false;
                        sha.TransformBlock(part, 0, read, null, 0);
                        length -= read;
                    }
                    sha.TransformFinalBlock(part, 0, 0);
                    return BitConverter.ToString(sha.Hash).Replace("-", "").StartsWith(hash, StringComparison.OrdinalIgnoreCase);
                }
            }
        }

        static bool Find(FileStream file, out long at, out long length)
        {
            const int Tail = 9;
            var part = new byte[(1 << 20) + Tail];
            int kept = 0;
            for (long start = 0; ;)
            {
                int read = file.Read(part, kept, part.Length - kept);
                int have = kept + read;
                for (int i = 4; i + Mark.Length <= have; i++)
                {
                    if (part[i] != Mark[0] || part[i + 1] != Mark[1] || part[i + 2] != Mark[2] || part[i + 3] != Mark[3] || part[i + 4] != Mark[4] || part[i + 5] != Mark[5]) continue;
                    length = BitConverter.ToUInt32(part, i - 4);
                    at = start + i;
                    // В программе могут встретиться и чужие архивы, но этот занимает почти весь файл
                    if (length > file.Length / 2 && at + length <= file.Length) return true;
                }
                if (read == 0) break;
                kept = Math.Min(Tail, have);
                Buffer.BlockCopy(part, have - kept, part, 0, kept);
                start += have - kept;
            }
            at = length = 0;
            return false;
        }
    }
}
