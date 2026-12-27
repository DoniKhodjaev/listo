using System;
using System.Globalization;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;

namespace Listo.Setup
{
    /// <summary>Движение. Если в Windows анимация выключена, всё сразу встаёт на место.</summary>
    static class Motion
    {
        public static bool On = SystemParameters.ClientAreaAnimation;
        public static readonly IEasingFunction Out = new CubicEase { EasingMode = EasingMode.EaseOut };
        public static readonly IEasingFunction InOut = new CubicEase { EasingMode = EasingMode.EaseInOut };
        public static readonly IEasingFunction Spring = new BackEase { EasingMode = EasingMode.EaseOut, Amplitude = 0.55 };

        public static void To(IAnimatable what, DependencyProperty property, double value, int ms, IEasingFunction ease = null, int after = 0, Action then = null)
        {
            if (!On || ms == 0)
            {
                what.BeginAnimation(property, null);
                ((DependencyObject)what).SetValue(property, value);
                if (then != null) then();
                return;
            }
            var a = new DoubleAnimation(value, TimeSpan.FromMilliseconds(ms)) { EasingFunction = ease ?? Out, BeginTime = TimeSpan.FromMilliseconds(after) };
            if (then != null) a.Completed += delegate { then(); };
            what.BeginAnimation(property, a);
        }
    }

    static class Typeset
    {
        public static FormattedText Line(string text, double size, FontWeight weight, Brush ink)
        {
#pragma warning disable 618
            return new FormattedText(text, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, new Typeface(Look.Font, FontStyles.Normal, weight, FontStretches.Normal), size, ink);
#pragma warning restore 618
        }

        public static TextBlock Text(string text, double size, double line, Brush ink, FontWeight? weight = null)
        {
            var t = new TextBlock
            {
                Text = text, FontFamily = Look.Font, FontSize = size, LineHeight = line, LineStackingStrategy = LineStackingStrategy.BlockLineHeight,
                Foreground = ink, FontWeight = weight ?? FontWeights.Normal, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center,
            };
            Typography.SetNumeralAlignment(t, FontNumeralAlignment.Tabular);
            return t;
        }

        /// <summary>Строки примерно одной длины, как text-wrap: balance на сайте: без одинокого слова внизу.</summary>
        public static TextBlock Balanced(TextBlock t, double widest)
        {
            t.Measure(new Size(widest, double.PositiveInfinity));
            double height = t.DesiredSize.Height, from = widest / 3, to = widest;
            while (to - from > 2)
            {
                double middle = (from + to) / 2;
                t.Measure(new Size(middle, double.PositiveInfinity));
                if (t.DesiredSize.Height > height + 0.5 || t.DesiredSize.Width > middle + 0.5) from = middle; else to = middle;
            }
            t.Width = Math.Ceiling(to);
            return t;
        }

        /// <summary>Длинный путь сокращается посередине: диск и последняя папка видны всегда.</summary>
        public static string Shorten(string path, double size, double widest)
        {
            if (Line(path, size, FontWeights.Normal, Brushes.Black).Width <= widest) return path;
            for (int cut = 1; cut < path.Length - 4; cut++)
            {
                int left = (path.Length - cut) / 3, right = path.Length - cut - left;
                string s = path.Substring(0, left) + "…" + path.Substring(path.Length - right);
                if (Line(s, size, FontWeights.Normal, Brushes.Black).Width <= widest) return s;
            }
            return path;
        }
    }

    /// <summary>Кнопка, которую рисуем сами. Нажатие, клавиши и имя для чтения с экрана остаются от обычной.</summary>
    abstract class Drawn : Button
    {
        static readonly DependencyProperty OverProperty = DependencyProperty.Register("Over", typeof(double), typeof(Drawn),
            new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));

        protected readonly Look Look;
        protected double Over { get { return (double)GetValue(OverProperty); } }

        protected Drawn(Look look, double ring)
        {
            Look = look;
            Template = null;
            Cursor = Cursors.Hand;
            RenderTransformOrigin = new Point(0.5, 0.5);
            FocusVisualStyle = Ring(look, ring);
            IsEnabledChanged += delegate { InvalidateVisual(); };
        }

        /// <summary>Рамка видна, только когда по окну ходят с клавиатуры</summary>
        public static Style Ring(Look look, double radius)
        {
            var r = new FrameworkElementFactory(typeof(Rectangle));
            r.SetValue(Rectangle.RadiusXProperty, radius);
            r.SetValue(Rectangle.RadiusYProperty, radius);
            r.SetValue(Shape.StrokeProperty, look.Focus);
            r.SetValue(Shape.StrokeThicknessProperty, 3.0);
            r.SetValue(MarginProperty, new Thickness(-5));
            r.SetValue(SnapsToDevicePixelsProperty, false);
            var style = new Style();
            style.Setters.Add(new Setter(TemplateProperty, new ControlTemplate { VisualTree = r }));
            return style;
        }

        protected override void OnMouseEnter(MouseEventArgs e) { base.OnMouseEnter(e); Motion.To(this, OverProperty, 1, 150); }
        protected override void OnMouseLeave(MouseEventArgs e) { base.OnMouseLeave(e); Motion.To(this, OverProperty, 0, 180); }
        protected override void OnIsPressedChanged(DependencyPropertyChangedEventArgs e) { base.OnIsPressedChanged(e); InvalidateVisual(); }
    }

    /// <summary>Главная и вторая кнопки сайта: .go и .ghost</summary>
    sealed class Pill : Drawn
    {
        public enum Kind { Main, Quiet, Danger }
        const double Size_ = 17, Pad = 26, Tall = 48;
        Kind kind;
        readonly ScaleTransform press = new ScaleTransform(1, 1);

        public Pill(Look look, string text, Kind kind) : base(look, Tall / 2 + 5)
        {
            this.kind = kind;
            Content = text;
            Height = Tall;
            RenderTransform = press;
        }

        public void Turn(string text, Kind next)
        {
            kind = next;
            Content = text;
            InvalidateMeasure();
            InvalidateVisual();
        }

        FormattedText Label()
        {
            return Typeset.Line(Content as string ?? "", Size_, FontWeights.SemiBold, kind == Kind.Quiet ? Look.Ink : Brushes.White);
        }

        protected override Size MeasureOverride(Size available) { return new Size(Math.Max(120, Math.Ceiling(Label().Width) + Pad * 2), Tall); }

        protected override void OnRender(DrawingContext dc)
        {
            var box = new Rect(RenderSize);
            double r = box.Height / 2;
            if (!IsEnabled) dc.PushOpacity(0.5);
            dc.DrawRoundedRectangle(kind == Kind.Main ? Look.Accent : kind == Kind.Danger ? Look.Bad : Look.Fill, null, box, r, r);
            if (IsEnabled && Over > 0)
            {
                dc.PushOpacity(Over);
                dc.DrawRoundedRectangle(kind == Kind.Main ? Look.AccentPress : kind == Kind.Danger ? Look.BadPress : Look.Fill, null, box, r, r);
                dc.Pop();
            }
            var t = Label();
            dc.DrawText(t, new Point((box.Width - t.Width) / 2, (box.Height - t.Height) / 2));
            if (!IsEnabled) dc.Pop();
        }

        protected override void OnIsPressedChanged(DependencyPropertyChangedEventArgs e)
        {
            base.OnIsPressedChanged(e);
            Motion.To(press, ScaleTransform.ScaleXProperty, IsPressed ? 0.975 : 1, 160);
            Motion.To(press, ScaleTransform.ScaleYProperty, IsPressed ? 0.975 : 1, 160);
        }
    }

    /// <summary>Ссылка: синий текст, подчёркнут под указателем</summary>
    sealed class Link : Drawn
    {
        readonly double size;
        readonly bool calm;

        public Link(Look look, string text, double size, bool calm = false) : base(look, 8)
        {
            this.size = size;
            this.calm = calm;
            Content = text;
        }

        FormattedText Label() { return Typeset.Line(Content as string ?? "", size, FontWeights.SemiBold, calm ? Look.Ink2 : Look.AccentInk); }

        protected override Size MeasureOverride(Size available)
        {
            var t = Label();
            return new Size(Math.Ceiling(t.Width), Math.Ceiling(t.Height));
        }

        protected override void OnRender(DrawingContext dc)
        {
            var t = Label();
            // Прозрачное поле вокруг: попасть по одной тонкой строке трудно
            dc.DrawRectangle(Brushes.Transparent, null, new Rect(-8, -9, RenderSize.Width + 16, RenderSize.Height + 18));
            if (IsMouseOver) t.SetTextDecorations(TextDecorations.Underline);
            dc.DrawText(t, new Point(0, 0));
        }
    }

    /// <summary>Строка списка: у выбранной галочка</summary>
    sealed class Choice : Drawn
    {
        const double Wide = 172, Tall = 36;
        readonly bool on;

        public Choice(Look look, string text, bool on) : base(look, 13)
        {
            this.on = on;
            Content = text;
            Width = Wide;
            Height = Tall;
        }

        protected override void OnRender(DrawingContext dc)
        {
            var box = new Rect(RenderSize);
            dc.DrawRectangle(Brushes.Transparent, null, box);
            if (Over > 0)
            {
                dc.PushOpacity(Over);
                dc.DrawRoundedRectangle(Look.Fill, null, box, 8, 8);
                dc.Pop();
            }
            var t = Typeset.Line(Content as string ?? "", 14, FontWeights.SemiBold, Look.Ink);
            dc.DrawText(t, new Point(12, (box.Height - t.Height) / 2));
            if (!on) return;
            var pen = new Pen(Look.AccentInk, 2) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round };
            double x = box.Width - 27, y = Math.Round(box.Height / 2);
            dc.DrawLine(pen, new Point(x, y), new Point(x + 4, y + 4));
            dc.DrawLine(pen, new Point(x + 4, y + 4), new Point(x + 12, y - 5));
        }
    }

    /// <summary>Свернуть и закрыть, как у окон Windows</summary>
    sealed class Caption : Drawn
    {
        readonly bool cross;

        public Caption(Look look, bool cross, string name) : base(look, 0)
        {
            this.cross = cross;
            Width = 46;
            Height = 40;
            Focusable = false;
            Cursor = Cursors.Arrow;
            AutomationProperties.SetName(this, name);
        }

        protected override void OnRender(DrawingContext dc)
        {
            var box = new Rect(RenderSize);
            dc.DrawRectangle(Brushes.Transparent, null, box);
            if (IsEnabled && Over > 0)
            {
                dc.PushOpacity(Over);
                dc.DrawRectangle(cross ? Close : Look.Fill, null, box);
                dc.Pop();
            }
            var ink = cross && IsEnabled && IsMouseOver ? Brushes.White : Look.Ink;
            if (!IsEnabled) dc.PushOpacity(0.3);
            var pen = new Pen(ink, 1);
            double x = Math.Floor(box.Width / 2), y = Math.Floor(box.Height / 2);
            if (cross)
            {
                dc.DrawLine(pen, new Point(x - 5, y - 5), new Point(x + 5, y + 5));
                dc.DrawLine(pen, new Point(x + 5, y - 5), new Point(x - 5, y + 5));
            }
            else dc.DrawLine(pen, new Point(x - 5, y + 0.5), new Point(x + 5, y + 0.5));
            if (!IsEnabled) dc.Pop();
        }

        static readonly Brush Close = Look.Paint(0xc42b1c);
    }

    /// <summary>Строка с переключателем: .check из программы</summary>
    sealed class Switch : CheckBox
    {
        static readonly DependencyProperty KnobProperty = DependencyProperty.Register("Knob", typeof(double), typeof(Switch),
            new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));

        readonly Look look;
        readonly string text, note;
        const double PadX = 18, Wide = 40, High = 24;

        public Switch(Look look, string text, string note, bool on)
        {
            this.look = look;
            this.text = text;
            this.note = note;
            Template = null;
            Cursor = Cursors.Hand;
            FocusVisualStyle = Drawn.Ring(look, 14);
            IsChecked = on;
            SetValue(KnobProperty, on ? 1.0 : 0.0);
            AutomationProperties.SetName(this, text);
            if (note != null) AutomationProperties.SetHelpText(this, note);
            Checked += delegate { Turn(true); };
            Unchecked += delegate { Turn(false); };
        }

        /// <summary>Срабатывает и от мыши, и от клавиш, и от программы чтения с экрана. Последняя события Click не вызывает.</summary>
        public event Action<bool> Turned;

        void Turn(bool on)
        {
            Motion.To(this, KnobProperty, on ? 1 : 0, 240);
            if (Turned != null) Turned(on);
        }

        FormattedText Note(double width)
        {
            var t = Typeset.Line(note, 13, FontWeights.Normal, look.Ink3);
            t.MaxTextWidth = Math.Max(10, width - PadX * 2 - Wide - 18);
            t.LineHeight = 18;
            return t;
        }

        protected override Size MeasureOverride(Size available)
        {
            double width = double.IsInfinity(available.Width) ? 480 : available.Width;
            return new Size(width, note == null ? 50 : 14 + 21 + 2 + Note(width).Height + 13);
        }

        protected override void OnRender(DrawingContext dc)
        {
            double knob = (double)GetValue(KnobProperty), w = RenderSize.Width, h = RenderSize.Height;
            dc.DrawRectangle(Brushes.Transparent, null, new Rect(RenderSize));
            if (!IsEnabled) dc.PushOpacity(0.5);
            var t = Typeset.Line(text, 15, FontWeights.SemiBold, look.Ink);
            if (note == null) dc.DrawText(t, new Point(PadX, (h - t.Height) / 2));
            else
            {
                dc.DrawText(t, new Point(PadX, 14 + (21 - t.Height) / 2));
                dc.DrawText(Note(w), new Point(PadX, 14 + 21 + 2));
            }
            var box = new Rect(w - PadX - Wide, Math.Round((h - High) / 2), Wide, High);
            dc.DrawRoundedRectangle(look.Fill2, null, box, High / 2, High / 2);
            dc.PushOpacity(knob);
            dc.DrawRoundedRectangle(look.Accent, null, box, High / 2, High / 2);
            dc.Pop();
            var at = new Point(box.Left + High / 2 + (Wide - High) * knob, box.Top + High / 2);
            dc.DrawEllipse(KnobShade, null, new Point(at.X, at.Y + 1), 10.6, 10.6);
            dc.DrawEllipse(Brushes.White, null, at, 10, 10);
            if (!IsEnabled) dc.Pop();
        }

        static readonly Brush KnobShade = Look.Paint(0x000000, 0.14);
    }
}
