using System;
using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Media;

namespace Listo.Setup
{
    /// <summary>
    /// Слово Listo, где вместо последней буквы стоит кольцо со знака программы. Оно же показывает ход работы:
    /// заполняется по часовой стрелке, а в конце у него загибается уголок, и слово дописано.
    /// </summary>
    sealed class Wordmark : FrameworkElement
    {
        // Контуры L, i, s, t напечатал desktop/installer/fonts.py. Единица здесь один кегль, базовая линия в нуле
        const string Letters =
            "M0.0514 0V-0.7275H0.2117V-0.137H0.539V0Z " +
            "M0.5793 0V-0.5156H0.7329V0ZM0.6558 -0.5745Q0.6182 -0.5745 0.5938 -0.5973Q0.5694 -0.6201 0.5694 -0.6547Q0.5694 -0.6892 0.5938 -0.7118Q0.6182 -0.7344 0.6555 -0.7344Q0.6932 -0.7344 0.7177 -0.7119Q0.7422 -0.6893 0.7422 -0.6545Q0.7422 -0.62 0.7177 -0.5972Q0.6932 -0.5745 0.6558 -0.5745Z " +
            "M1.0208 0.0126Q0.9522 0.0126 0.8988 -0.0083Q0.8454 -0.0293 0.8135 -0.0688Q0.7815 -0.1083 0.7769 -0.1632H0.9282Q0.932 -0.1317 0.9552 -0.1136Q0.9785 -0.0954 1.0183 -0.0954Q1.0563 -0.0954 1.0778 -0.1095Q1.0993 -0.1235 1.0993 -0.1457Q1.0993 -0.1646 1.0824 -0.1763Q1.0656 -0.1881 1.0343 -0.1941L0.9427 -0.2112Q0.8672 -0.2255 0.8279 -0.2636Q0.7886 -0.3018 0.7886 -0.3619Q0.7886 -0.4117 0.8156 -0.4487Q0.8427 -0.4857 0.8929 -0.5061Q0.9431 -0.5264 1.0121 -0.5264Q1.0811 -0.5264 1.1321 -0.5049Q1.1831 -0.4834 1.2118 -0.4442Q1.2405 -0.4049 1.2419 -0.3506H1.1002Q1.0997 -0.38 1.0765 -0.3995Q1.0533 -0.419 1.017 -0.419Q0.9816 -0.419 0.9615 -0.4044Q0.9415 -0.3899 0.9415 -0.3687Q0.9415 -0.3501 0.9573 -0.3381Q0.9731 -0.3261 1.0013 -0.3204L1.1015 -0.3015Q1.1803 -0.2864 1.2176 -0.2521Q1.2549 -0.2178 1.2549 -0.1606Q1.2549 -0.1084 1.2253 -0.0695Q1.1958 -0.0305 1.143 -0.009Q1.0902 0.0126 1.0208 0.0126Z " +
            "M1.6062 -0.5156V-0.3959H1.2582V-0.5156ZM1.3469 -0.6562H1.5005V-0.1649Q1.5005 -0.1394 1.5108 -0.1296Q1.5211 -0.1197 1.5498 -0.1197Q1.5622 -0.1197 1.5798 -0.1197Q1.5973 -0.1197 1.6062 -0.1197V0Q1.5932 0 1.5684 0Q1.5436 0 1.518 0Q1.4295 0 1.3882 -0.034Q1.3469 -0.0679 1.3469 -0.1401Z";

        const double Left = 0.0514, Rise = 0.7344, Below = 0.0126, X = 1.9085, Y = -0.2578, R = 0.2695;
        const double Wide = X + R - Left, Tall = Rise + Below;
        /// <summary>Знак начерчен в квадрате 32 на 32, радиус его кольца 10,2: public/favicon.svg</summary>
        const double Unit = R / 10.2;
        const double Thick = 5.5 * Unit;

        static readonly Geometry Text = Geometry.Parse("F1 " + Letters);

        public static readonly DependencyProperty ProgressProperty = Drawn("Progress");
        public static readonly DependencyProperty FoldProperty = Drawn("Fold");

        static DependencyProperty Drawn(string name)
        {
            return DependencyProperty.Register(name, typeof(double), typeof(Wordmark),
                new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));
        }

        readonly Look look;
        readonly double em;

        public Wordmark(Look look, double em)
        {
            this.look = look;
            this.em = em;
        }

        /// <summary>Сколько сделано, от 0 до 1</summary>
        public double Progress { get { return (double)GetValue(ProgressProperty); } set { SetValue(ProgressProperty, value); } }

        /// <summary>Насколько загнут уголок, от 0 до 1. Чуть больше единицы тоже бывает: уголок пружинит</summary>
        public double Fold { get { return (double)GetValue(FoldProperty); } set { SetValue(FoldProperty, value); } }

        protected override Size MeasureOverride(Size available)
        {
            return new Size(Wide * em, Tall * em);
        }

        protected override void OnRender(DrawingContext dc)
        {
            dc.PushTransform(new MatrixTransform(em, 0, 0, em, -Left * em, Rise * em));
            dc.DrawGeometry(look.Ink, null, Text);
            double done = Math.Max(0, Math.Min(1, Progress)), fold = Math.Max(0, Fold);
            double middle = R - Thick / 2;
            if (done < 1)
            {
                dc.DrawEllipse(null, new Pen(look.Track, Thick), new Point(X, Y), middle, middle);
                if (done > 0) dc.DrawGeometry(null, new Pen(look.Accent, Thick) { StartLineCap = PenLineCap.Round, EndLineCap = PenLineCap.Round }, Arc(middle, done));
            }
            else
            {
                dc.DrawGeometry(look.Accent, null, Ring(Math.Min(1, fold)));
                if (fold > 0) dc.DrawGeometry(look.Flap, null, Flap(fold));
            }
            dc.Pop();
        }

        static Point At(double degrees, double radius)
        {
            double a = degrees * Math.PI / 180;
            return new Point(X + radius * Math.Cos(a), Y + radius * Math.Sin(a));
        }

        static Geometry Arc(double radius, double part)
        {
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(At(-90, radius), false, false);
                c.ArcTo(At(-90 + 359.99 * part, radius), new Size(radius, radius), 0, part > 0.5, SweepDirection.Clockwise, true, false);
            }
            g.Freeze();
            return g;
        }

        static Point InSign(double x, double y)
        {
            return new Point(X + (x - 16) * Unit, Y + (y - 16) * Unit);
        }

        /// <summary>Кольцо, у которого правая верхняя четверть расправляется в угол листа со срезанным уголком</summary>
        static Geometry Ring(double fold)
        {
            var g = new StreamGeometry { FillRule = FillRule.EvenOdd };
            using (var c = g.Open())
            {
                c.BeginFigure(At(-90, R), true, true);
                for (double a = -87; a < 0; a += 3)
                {
                    double t = a * Math.PI / 180, cos = Math.Cos(t), sin = Math.Sin(t);
                    double corner = Math.Min(Math.Min(10.2 / -sin, 10.2 / cos), 14.5 / (cos - sin)) * Unit;
                    c.LineTo(At(a, R + (corner - R) * fold), true, true);
                }
                c.LineTo(At(0, R), true, true);
                c.ArcTo(At(-90, R), new Size(R, R), 0, true, SweepDirection.Clockwise, true, true);
                double inner = R - Thick;
                c.BeginFigure(At(-90, inner), true, true);
                c.ArcTo(At(90, inner), new Size(inner, inner), 0, false, SweepDirection.Clockwise, true, true);
                c.ArcTo(At(-90, inner), new Size(inner, inner), 0, false, SweepDirection.Clockwise, true, true);
            }
            g.Freeze();
            return g;
        }

        /// <summary>Загнутый уголок: раскрывается от линии сгиба внутрь листа</summary>
        static Geometry Flap(double fold)
        {
            Point a = InSign(20.3, 5.8), b = InSign(26.2, 11.7), line = InSign(23.25, 8.75), full = InSign(20.3, 11.7);
            var tip = line + (full - line) * fold;
            double round = Math.Min(1.8 / 5.9, 0.9);
            Point before = tip + (a - tip) * round, after = tip + (b - tip) * round;
            var g = new StreamGeometry();
            using (var c = g.Open())
            {
                c.BeginFigure(b, true, true);
                c.LineTo(after, true, true);
                c.QuadraticBezierTo(tip, before, true, true);
                c.LineTo(a, true, true);
            }
            g.Freeze();
            return g;
        }

        protected override AutomationPeer OnCreateAutomationPeer()
        {
            return new Peer(this);
        }

        /// <summary>Программа чтения с экрана видит здесь полосу хода с процентами</summary>
        sealed class Peer : FrameworkElementAutomationPeer, IRangeValueProvider
        {
            public Peer(Wordmark owner) : base(owner) { }
            Wordmark Mark { get { return (Wordmark)Owner; } }
            protected override string GetNameCore() { return "Listo"; }
            protected override string GetClassNameCore() { return "ProgressBar"; }
            protected override AutomationControlType GetAutomationControlTypeCore() { return AutomationControlType.ProgressBar; }
            public override object GetPattern(PatternInterface pattern) { return pattern == PatternInterface.RangeValue ? this : base.GetPattern(pattern); }
            public bool IsReadOnly { get { return true; } }
            public double LargeChange { get { return double.NaN; } }
            public double SmallChange { get { return double.NaN; } }
            public double Maximum { get { return 100; } }
            public double Minimum { get { return 0; } }
            public double Value { get { return Math.Round(Mark.Progress * 100); } }
            public void SetValue(double value) { throw new InvalidOperationException(); }
        }
    }
}
