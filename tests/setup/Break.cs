// Нажимает Ctrl+Break в чужой консоли: Break.exe <номер процесса>. Node так не умеет, в Windows он просто снимает процесс.
// Почему не Ctrl+C: его мог отключить тот, кто запустил проверки, и тогда он отключён у всех, кого запускают они
using System.Runtime.InteropServices;

static class Break
{
    static int Main(string[] args)
    {
        FreeConsole();
        return AttachConsole(int.Parse(args[0])) && GenerateConsoleCtrlEvent(1, 0) ? 0 : Marshal.GetLastWin32Error();
    }

    [DllImport("kernel32.dll")] static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(int process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(int what, int group);
}
