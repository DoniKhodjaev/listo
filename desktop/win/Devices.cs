using System;

/// <summary>Библиотека Windows, которая знает все сканеры с драйверами. Проверки подставляют вместо неё свою</summary>
static class Devices
{
    /// <summary>Сколько ждать занятый сканер, прежде чем попросить снова</summary>
    public const int Pause = 2000;
    public static object Manager() { return Activator.CreateInstance(Type.GetTypeFromProgID("WIA.DeviceManager", true)); }
}
