using System;
using System.ComponentModel;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;

namespace Listo.Setup
{
    /// <summary>Окно без рамки Windows: скругление и тень рисует Face.</summary>
    sealed class SetupWindow : Window
    {
        readonly Face face;

        public SetupWindow(Face face)
        {
            this.face = face;
            Title = face.Title;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.CanMinimize;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            SizeToContent = SizeToContent.WidthAndHeight;
            UseLayoutRounding = true;
            TaskbarItemInfo = new TaskbarItemInfo();
            Content = face;

            // На маленьком экране с крупным масштабом окно уменьшается, чтобы кнопка не ушла за край
            var area = SystemParameters.WorkArea;
            double fit = Math.Min(1, Math.Min(area.Width / (Face.Wide + 8), area.Height / (Face.Tall + 8)));
            if (fit < 1) face.LayoutTransform = new ScaleTransform(fit, fit);

            face.CloseAsked += Close;
            face.MinimizeAsked += () => WindowState = WindowState.Minimized;
            face.DragAsked += () => { if (Mouse.LeftButton == MouseButtonState.Pressed) DragMove(); };
            face.Spoken += title => Title = title;
            face.PickFolder = (title, start) => Machine.PickFolder(new WindowInteropHelper(this).Handle, title, start);
            face.Moved += part =>
            {
                TaskbarItemInfo.ProgressState = TaskbarItemProgressState.Normal;
                TaskbarItemInfo.ProgressValue = part;
            };
            face.Finished += () =>
            {
                TaskbarItemInfo.ProgressState = TaskbarItemProgressState.None;
                if (!IsActive) Machine.Blink(new WindowInteropHelper(this).Handle);
            };
            PreviewKeyDown += (s, e) => { if (e.Key == Key.Escape) { e.Handled = true; face.Escape(); } };

            Opacity = Motion.On ? 0 : 1;
            Loaded += delegate
            {
                // Окно запускает установщик, у которого своего окна нет. Без этого Windows может оставить нас позади
                Activate();
                Topmost = true;
                Topmost = false;
                Motion.To(this, OpacityProperty, 1, 170);
            };
        }

        protected override void OnClosing(CancelEventArgs e)
        {
            // Прервать на середине значит оставить половину программы
            if (face.Now == Page.Work) e.Cancel = true;
            base.OnClosing(e);
        }
    }
}
