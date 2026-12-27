using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;

namespace Listo.Setup
{
    enum Page { Ask, Options, Running, Work, Done, Failed, AskRemove, Removed }

    /// <summary>Всё, что видно в окне. Самого окна не знает, поэтому его можно нарисовать и в картинку: Shots.cs</summary>
    sealed class Face : Grid
    {
        public const double Wide = 800, Tall = 520, Around = 44;
        const double Em = 210, MarkTop = 98, TextTop = 296, Small = 0.5, Centre = 48;

        public event Action CloseAsked, MinimizeAsked, DragAsked, Finished;
        public event Action<double> Moved;
        /// <summary>Окно открывает выбор папки: ему нужно, поверх чего</summary>
        public Func<string, string, string> PickFolder = (title, start) => null;

        readonly Given given;
        readonly Look look;
        Words words;
        readonly Wordmark mark;
        readonly ScaleTransform markScale = new ScaleTransform(1, 1);
        readonly TranslateTransform markMove = new TranslateTransform();
        readonly Grid host = new Grid();
        readonly Grid bar = new Grid { Height = 40, VerticalAlignment = VerticalAlignment.Top };
        /// <summary>Список языков, когда он открыт</summary>
        readonly Grid over = new Grid();
        Link tongue;
        Caption close;

        // Что выбрал человек и что уже известно
        public readonly Installed Before;
        public Page Now { get; private set; }
        bool forAll, shortcut, data, langPicked, stuck;
        string folder, trouble, troubleTitle;
        bool broken;
        Job job;
        double shown;
        bool finished;
        TimeSpan last;
        TextBlock status;
        Button main;

        public Face(Given given, Look look, string lang, Installed before)
        {
            this.given = given;
            this.look = look;
            words = new Words(lang);
            Before = before;
            forAll = given.Remove ? given.ForAll : before != null && before.ForAll;
            shortcut = before == null || before.Shortcut;
            folder = given.Remove || given.Folder != "" ? given.Folder : Home(forAll);

            Width = Wide + Around * 2;
            Height = Tall + Around * 2;
            TextBlock.SetFontFamily(this, Look.Font);
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);

            // Тень лежит отдельно и рисуется один раз: иначе её пришлось бы считать на каждый кадр движения
            Children.Add(new Border
            {
                Margin = new Thickness(Around), CornerRadius = new CornerRadius(14), Background = look.Page, CacheMode = new BitmapCache(),
                Effect = new DropShadowEffect { BlurRadius = 42, ShadowDepth = 9, Direction = 270, Opacity = look.Dark ? 0.6 : 0.26, Color = Colors.Black },
            });
            var card = new Grid { Clip = new RectangleGeometry(new Rect(0, 0, Wide, Tall), 14, 14), Background = look.Page };
            card.MouseLeftButtonDown += (s, e) => { if (DragAsked != null) DragAsked(); };
            Children.Add(new Border { Margin = new Thickness(Around), Child = card });
            Children.Add(new Border { Margin = new Thickness(Around), CornerRadius = new CornerRadius(14), BorderBrush = look.Edge, BorderThickness = new Thickness(1), IsHitTestVisible = false });

            mark = new Wordmark(look, Em) { HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, MarkTop, 0, 0), RenderTransformOrigin = new Point(0.5, 0) };
            mark.RenderTransform = new TransformGroup { Children = { markScale, markMove } };
            card.Children.Add(mark);
            card.Children.Add(host);
            card.Children.Add(bar);
            card.Children.Add(over);
            KeyboardNavigation.SetTabNavigation(card, KeyboardNavigationMode.Cycle);

            if (given.Remove) { mark.Progress = 1; mark.Fold = 1; }
            Bar();
        }

        public string Title { get { return given.Remove ? words.RemoveTitle : Renewing ? words.UpdateTitle(given.Version) : words.SetupTitle(given.Version); } }
        /// <summary>Обновление одной кнопкой. Прежний Ottisk сам себя обновлять не умел</summary>
        public bool Renewing { get { return given.Update && Before != null && !Before.Former; } }

        string Home(bool all)
        {
            if (Before != null && Before.ForAll == all)
            {
                // Прежняя папка называлась Ottisk: новая встанет рядом под новым именем
                if (!string.Equals(System.IO.Path.GetFileName(Before.Folder), "Ottisk", StringComparison.OrdinalIgnoreCase)) return Before.Folder;
                return System.IO.Path.Combine(System.IO.Path.GetDirectoryName(Before.Folder) ?? Before.Folder, given.Name);
            }
            return System.IO.Path.Combine(Machine.Programs(all), given.Name);
        }

        // Шапка

        void Bar()
        {
            bar.Children.Clear();
            bar.Children.Add(new TextBlock { Text = Title, FontFamily = Look.Font, FontSize = 13, Foreground = look.Ink3, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(20, 0, 0, 0), IsHitTestVisible = false });
            var right = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            tongue = new Link(look, words.Own, 13, true) { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 14, 0) };
            AutomationProperties.SetName(tongue, words.Language + ", " + words.Own);
            tongue.Click += delegate { Languages(); };
            KeyboardNavigation.SetTabIndex(tongue, 100);
            var min = new Caption(look, false, words.Minimize);
            min.Click += delegate { if (MinimizeAsked != null) MinimizeAsked(); };
            close = new Caption(look, true, words.Close) { IsEnabled = Now != Page.Work };
            close.Click += delegate { if (CloseAsked != null) CloseAsked(); };
            right.Children.Add(tongue);
            right.Children.Add(min);
            right.Children.Add(close);
            bar.Children.Add(right);
        }

        /// <summary>Список языков поверх окна. Закрывают его щелчок мимо и Esc</summary>
        public void Languages()
        {
            var list = new StackPanel { Margin = new Thickness(6) };
            Choice own = null;
            for (int i = 0; i < Words.Names.GetLength(0); i++)
            {
                string code = Words.Names[i, 0];
                var row = new Choice(look, Words.Names[i, 1], code == words.Lang);
                row.Click += delegate { Fold(); if (code != words.Lang) Speak(code); };
                if (code == words.Lang) own = row;
                list.Children.Add(row);
            }
            KeyboardNavigation.SetTabNavigation(list, KeyboardNavigationMode.Cycle);
            KeyboardNavigation.SetDirectionalNavigation(list, KeyboardNavigationMode.Cycle);
            var box = new Border
            {
                Child = list, Background = look.Dark ? look.Box : look.Page, BorderBrush = look.Edge, BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(14),
                HorizontalAlignment = HorizontalAlignment.Right, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 38, 86, 0),
                Effect = new DropShadowEffect { BlurRadius = 28, ShadowDepth = 6, Direction = 270, Opacity = look.Dark ? 0.6 : 0.18, Color = Colors.Black },
            };
            var miss = new Border { Background = Brushes.Transparent };
            miss.MouseLeftButtonDown += (s, e) => { e.Handled = true; Fold(); };
            box.MouseLeftButtonDown += (s, e) => e.Handled = true;
            over.Children.Add(miss);
            over.Children.Add(box);
            Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(() => own.Focus()));
        }

        void Fold()
        {
            over.Children.Clear();
            tongue.Focus();
        }

        public event Action<string> Spoken;

        public void Speak(string lang)
        {
            words = new Words(lang);
            langPicked = true;
            Bar();
            Show(Now, true);
            if (Spoken != null) Spoken(Title);
        }

        // Страницы

        public void Show(Page page, bool quick = false)
        {
            Now = page;
            status = null;
            main = null;
            var next = Build(page);
            // Кнопки и буквы готовы раньше, чем страница проступит: клавиша Enter сработает сразу
            for (int i = host.Children.Count - 1; i >= 0; i--)
            {
                var old = host.Children[i];
                old.IsHitTestVisible = false;
                old.IsEnabled = false;
                if (quick) host.Children.Remove(old);
                else Motion.To(old, OpacityProperty, 0, 110, null, 0, () => host.Children.Remove(old));
            }
            next.Opacity = quick ? 1 : 0;
            host.Children.Add(next);
            if (!quick) Motion.To(next, OpacityProperty, 1, 220, null, 90);
            if (close != null) close.IsEnabled = page != Page.Work;
            // Слово уступает место параметрам и рассказу об ошибке, а пока идёт работа, стоит посередине окна
            bool small = page == Page.Options || page == Page.Failed;
            double scale = small ? Small : 1, move = small ? -30 : page == Page.Work ? Centre : 0;
            int ms = quick ? 0 : 420;
            Motion.To(markScale, ScaleTransform.ScaleXProperty, scale, ms, Motion.InOut);
            Motion.To(markScale, ScaleTransform.ScaleYProperty, scale, ms, Motion.InOut);
            Motion.To(markMove, TranslateTransform.YProperty, move, ms, Motion.InOut);
            if (main != null)
            {
                var focus = main;
                Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(() => focus.Focus()));
            }
        }

        FrameworkElement Build(Page page)
        {
            switch (page)
            {
                case Page.Ask: return Ask();
                case Page.Options: return Options();
                case Page.Running: return Running();
                case Page.Work: return Working();
                case Page.Done: return Done();
                case Page.Failed: return Failed();
                case Page.AskRemove: return AskRemove();
                default: return Removed();
            }
        }

        static StackPanel Column(double top)
        {
            return new StackPanel { VerticalAlignment = VerticalAlignment.Top, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, top, 0, 0) };
        }

        TextBlock Lead(string text, double size = 19, double line = 27)
        {
            var t = Typeset.Balanced(Typeset.Text(text, size, line, look.Ink2), 580);
            t.HorizontalAlignment = HorizontalAlignment.Center;
            return t;
        }

        TextBlock Head(string text)
        {
            var t = Typeset.Text(text, 28, 34, look.Ink, FontWeights.SemiBold);
            t.HorizontalAlignment = HorizontalAlignment.Center;
            return t;
        }

        StackPanel Row(double top, params UIElement[] all)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, top, 0, 0) };
            for (int i = 0; i < all.Length; i++)
            {
                if (i > 0) ((FrameworkElement)all[i]).Margin = new Thickness(12, 0, 0, 0);
                row.Children.Add(all[i]);
            }
            return row;
        }

        Pill Main(string text, Action act, Pill.Kind kind = Pill.Kind.Main)
        {
            var b = new Pill(look, text, kind) { IsDefault = true };
            b.Click += delegate { act(); };
            main = b;
            return b;
        }

        Pill Second(string text, Action act)
        {
            var b = new Pill(look, text, Pill.Kind.Quiet);
            b.Click += delegate { act(); };
            return b;
        }

        void Leave() { if (CloseAsked != null) CloseAsked(); }

        FrameworkElement Ask()
        {
            string lead = words.LeadNew, go = words.Install;
            if (Before != null && Before.Former) { lead = words.LeadRenamed; go = words.Update; }
            else if (Before != null)
            {
                int order = Order(Before.Version, given.Version);
                if (order == 0) { lead = words.LeadSame(given.Version); go = words.InstallAgain; }
                else if (order > 0) { lead = words.LeadNewer(Before.Version); go = words.InstallOlder(given.Version); }
                else { lead = words.LeadUpdate(Before.Version); go = words.Update; }
            }
            var c = Column(TextTop);
            c.Children.Add(Lead(lead));
            c.Children.Add(Row(26, Main(go, Begin)));
            var foot = Typeset.Text(words.Takes(words.Size(given.Size), Machine.Drive(folder)), 13, 18, look.Ink3);
            var more = new Link(look, words.Options, 13) { Margin = new Thickness(10, 0, 0, 0) };
            more.Click += delegate { Show(Page.Options); };
            c.Children.Add(Row(24, foot, more));
            return c;
        }

        static int Order(string a, string b)
        {
            Version x, y;
            return Version.TryParse(a, out x) && Version.TryParse(b, out y) ? x.CompareTo(y) : string.CompareOrdinal(a, b);
        }

        FrameworkElement Options()
        {
            var c = Column(184);
            var box = new StackPanel { Width = 480 };
            var all = new Switch(look, words.ForAll, words.ForAllNote, forAll) { IsEnabled = Before == null || !Before.ForAll };
            var path = new TextBlock { FontFamily = Look.Font, FontSize = 13, Foreground = look.Ink3, VerticalAlignment = VerticalAlignment.Center };
            Action write = () => { path.Text = Typeset.Shorten(folder, 13, 270); path.ToolTip = folder; };
            write();
            all.Turned += on =>
            {
                bool usual = string.Equals(folder, Home(forAll), StringComparison.OrdinalIgnoreCase);
                forAll = on;
                if (usual) folder = Home(forAll);
                write();
            };
            var link = new Switch(look, words.Shortcut, null, shortcut);
            link.Turned += on => shortcut = on;

            var place = new Grid { Height = 50 };
            var title = new TextBlock { Text = words.Folder, FontFamily = Look.Font, FontSize = 15, FontWeight = FontWeights.SemiBold, Foreground = look.Ink, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(18, 0, 14, 0) };
            var change = new Link(look, words.Change, 13) { VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(14, 0, 18, 0) };
            AutomationProperties.SetHelpText(change, folder);
            change.Click += delegate
            {
                string picked = PickFolder(words.PickFolder, System.IO.Path.GetDirectoryName(folder));
                if (picked == null) return;
                folder = Own(picked);
                write();
            };
            place.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            place.ColumnDefinitions.Add(new ColumnDefinition());
            place.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            path.HorizontalAlignment = HorizontalAlignment.Right;
            Grid.SetColumn(path, 1);
            Grid.SetColumn(change, 2);
            place.Children.Add(title);
            place.Children.Add(path);
            place.Children.Add(change);

            box.Children.Add(all);
            box.Children.Add(Divider());
            box.Children.Add(link);
            box.Children.Add(Divider());
            box.Children.Add(place);
            c.Children.Add(new Border { CornerRadius = new CornerRadius(16), Background = look.Box, Child = box });
            c.Children.Add(Row(26, Main(words.OptionsDone, () => Show(Page.Ask))));
            return c;
        }

        /// <summary>
        /// Программе нужна своя папка: при удалении она исчезает целиком. Поэтому к выбранной, если это не прежняя папка Listo, добавляем имя.
        /// </summary>
        string Own(string picked)
        {
            picked = picked.TrimEnd('\\');
            if (string.Equals(System.IO.Path.GetFileName(picked), given.Name, StringComparison.OrdinalIgnoreCase)) return picked;
            return System.IO.Path.Combine(picked + "\\", given.Name);
        }

        UIElement Divider() { return new Border { Height = 1, Background = look.Line, Margin = new Thickness(18, 0, 0, 0) }; }

        string RunningFolder { get { return given.Remove ? folder : Before == null ? null : Before.Folder; } }
        bool Former { get { return !given.Remove && Before != null && Before.Former; } }

        FrameworkElement Running()
        {
            var c = Column(TextTop);
            c.Children.Add(Lead(stuck ? words.StillRunning(Former) : words.Running(Former)));
            Pill go = null;
            go = Main(stuck ? words.Continue : words.CloseAndGo(Former), () =>
            {
                go.IsEnabled = false;
                go.Turn(words.Closing, Pill.Kind.Main);
                CloseApp(true);
            });
            c.Children.Add(Row(26, go));
            return c;
        }

        /// <summary>Обновление одной кнопкой. Программа уже закрывается сама, осталось её дождаться.</summary>
        public void Renew()
        {
            Show(Page.Work, true);
            CloseApp(false);
        }

        /// <param name="commands">Прерывать ли команды в терминале. Без спроса нельзя: обновление подождёт, пока они закончат, и только потом спросит</param>
        void CloseApp(bool commands)
        {
            Machine.AskToClose(RunningFolder, commands);
            var since = Stopwatch.StartNew();
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
            timer.Tick += delegate
            {
                var left = Machine.Running(RunningFolder);
                foreach (var p in left) p.Dispose();
                if (left.Count > 0 && since.Elapsed.TotalSeconds < 8) return;
                timer.Stop();
                stuck = left.Count > 0;
                if (stuck) Show(Page.Running); else Go();
            };
            timer.Start();
        }

        // Работа

        void Begin()
        {
            stuck = false;
            var open = Machine.Running(RunningFolder);
            foreach (var p in open) p.Dispose();
            if (open.Count > 0) Show(Page.Running); else Go();
        }

        /// <summary>Место нужно трижды: под архив, под распакованное и под саму программу. Первые два куска потом освобождаются.</summary>
        string Shortage()
        {
            string temp = System.IO.Path.GetTempPath();
            long spare = 60L << 20, room = given.Packed + given.Size + spare, home = given.Size + spare;
            bool same = string.Equals(Machine.Drive(temp), Machine.Drive(folder), StringComparison.OrdinalIgnoreCase);
            if (same) room += home;
            long free = Machine.Free(temp);
            if (free < room) return words.NoSpace(Machine.Drive(temp), words.Size(free), words.Size(room));
            free = Machine.Free(folder);
            if (!same && free < home) return words.NoSpace(Machine.Drive(folder), words.Size(free), words.Size(home));
            return null;
        }

        void Go()
        {
            if (!given.Remove)
            {
                string bad = Shortage() ?? (!forAll && !Machine.CanWrite(folder) ? words.NoWriting(folder) : null);
                if (bad != null) { Fail(NotDone, bad); return; }
            }
            Action<Outcome> ended = o => Dispatcher.BeginInvoke(new Action(() => Ended(o)));
            job = given.Remove ? Job.Remove(given, folder, forAll, data, ended) : Job.Install(given, folder, forAll, shortcut, langPicked ? words.Lang : Before == null ? null : Before.Lang, ended);
            shown = 0;
            finished = false;
            last = TimeSpan.Zero;
            if (given.Remove) Motion.To(mark, Wordmark.FoldProperty, 0, 260, Motion.InOut); else mark.Fold = 0;
            Show(Page.Work);
            CompositionTarget.Rendering += Frame;
        }

        /// <summary>Файлы ложатся рывками, а круг идёт ровно: каждый кадр проходит часть пути до измеренного.</summary>
        void Frame(object sender, EventArgs e)
        {
            var at = ((RenderingEventArgs)e).RenderingTime;
            double dt = last == TimeSpan.Zero ? 0.016 : Math.Min(0.1, (at - last).TotalSeconds);
            last = at;
            double goal = finished ? 1 : job.Part;
            shown += (goal - shown) * (1 - Math.Exp(-dt / (finished ? 0.12 : 0.28)));
            if (goal - shown < 0.0005) shown = goal;
            // При удалении уголок сначала распрямляется, и только потом кольцо убывает
            if (!given.Remove) mark.Progress = shown;
            else if (mark.Fold < 0.02) mark.Progress = Math.Min(0.9999, 1 - shown);
            Say();
            if (Moved != null) Moved(shown);
            if (!finished || shown < 1) return;
            CompositionTarget.Rendering -= Frame;
            if (given.Remove) { mark.Progress = 0; Show(Page.Removed); }
            else
            {
                mark.Progress = 1;
                Motion.To(mark, Wordmark.FoldProperty, 1, 520, Motion.Spring);
                Show(Page.Done);
                if (Renewing) OpenApp(null);
            }
            if (Finished != null) Finished();
        }

        void Ended(Outcome outcome)
        {
            if (outcome == Outcome.Done) { finished = true; return; }
            CompositionTarget.Rendering -= Frame;
            broken = outcome == Outcome.Broken;
            string why = outcome == Outcome.NoPermission ? Before != null && Before.ForAll ? words.NoPermissionForAll : words.NoPermission : broken ? words.Broken : outcome == Outcome.Busy ? given.Remove ? words.Left(folder) : words.Busy : words.Stopped(job.Code);
            if (given.Remove) { mark.Progress = 1; Motion.To(mark, Wordmark.FoldProperty, 1, 300); }
            else mark.Progress = 0;
            Fail(NotDone, why);
            if (Finished != null) Finished();
        }

        string NotDone { get { return given.Remove ? words.NotRemoved : Renewing ? words.NotUpdated : words.NotInstalled; } }

        void Fail(string title, string why)
        {
            troubleTitle = title;
            trouble = why;
            Show(Page.Failed);
        }

        FrameworkElement Working()
        {
            var c = Column(TextTop + Centre);
            status = Lead(" ");
            status.Width = 580;
            Live(status);
            c.Children.Add(status);
            Say();
            return c;
        }

        void Say()
        {
            if (status == null) return;
            if (job == null) { status.Text = words.StageClose; return; }
            string stage = given.Remove ? words.StageRemove
                : forAll && shown < 0.005 && !Machine.Elevated() ? words.AskingWindows
                : shown < Job.Cleaned && Before != null ? words.StageOld
                : shown < Job.Unpacked ? words.StageUnpack
                : shown < Job.Copied ? words.StageCopy
                : words.StageLast;
            string text = stage == words.AskingWindows ? stage : words.Percent(stage, shown);
            if (status.Text != text) status.Text = text;
        }

        /// <summary>Программа чтения с экрана сама произносит новый текст. Свойство есть с .NET 4.7.1, без него обойдёмся.</summary>
        static void Live(UIElement e)
        {
            try { SetLive(e); } catch (MissingMethodException) { }
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        static void SetLive(UIElement e) { AutomationProperties.SetLiveSetting(e, AutomationLiveSetting.Polite); }

        FrameworkElement Done()
        {
            var c = Column(TextTop - 4);
            c.Children.Add(Head(Renewing ? words.Updated : words.Ready));
            var note = Lead(Renewing ? words.UpdatedNote : words.ReadyNote);
            note.Margin = new Thickness(0, 6, 0, 0);
            c.Children.Add(note);
            if (Renewing) return c;
            Pill open = null;
            open = Main(words.Open, () => OpenApp(open));
            c.Children.Add(Row(26, open, Second(words.Close, Leave)));
            return c;
        }

        /// <summary>Окно установщика уходит, когда программа уже на экране: пустой паузы между ними нет.</summary>
        void OpenApp(Pill button)
        {
            if (button != null)
            {
                button.IsEnabled = false;
                button.Turn(words.Opening, Pill.Kind.Main);
            }
            try { Machine.Open(System.IO.Path.Combine(folder, given.Name + ".exe")); }
            catch (Exception) { Leave(); return; }
            var since = Stopwatch.StartNew();
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(150) };
            timer.Tick += delegate
            {
                if (!Machine.HasWindow(folder) && since.Elapsed.TotalSeconds < 15) return;
                timer.Stop();
                Leave();
            };
            timer.Start();
        }

        FrameworkElement Failed()
        {
            var c = Column(196);
            c.Children.Add(Head(troubleTitle));
            var note = Lead(trouble, 17, 25);
            note.Margin = new Thickness(0, 8, 0, 0);
            c.Children.Add(note);
            var go = broken && given.Site != "" ? Main(words.DownloadAgain, () => { try { Process.Start(given.Site); } catch (Exception) { } Leave(); })
                : Main(words.Again, Begin);
            // Прежняя версия обычно цела: из неё сюда пришли, в неё и вернуться
            Pill back = null;
            back = Renewing && System.IO.File.Exists(System.IO.Path.Combine(folder, given.Name + ".exe")) ? Second(words.Open, () => OpenApp(back)) : Second(words.Close, Leave);
            var all = new List<UIElement> { go, back };
            c.Children.Add(Row(26, all.ToArray()));
            if (!given.Remove && !broken)
            {
                var more = new Link(look, words.Options, 13);
                more.Click += delegate { Show(Page.Options); };
                c.Children.Add(Row(24, more));
            }
            return c;
        }

        FrameworkElement AskRemove()
        {
            var c = Column(TextTop - 22);
            c.Children.Add(Lead(words.AskRemove));
            Pill go = null;
            var also = new Switch(look, words.RemoveData, words.RemoveDataNote, data) { Width = 480 };
            also.Turned += on =>
            {
                data = on;
                go.Turn(data ? words.RemoveAll : words.Remove, data ? Pill.Kind.Danger : Pill.Kind.Main);
            };
            c.Children.Add(new Border { CornerRadius = new CornerRadius(16), Background = look.Box, Child = also, Margin = new Thickness(0, 14, 0, 0) });
            go = Main(data ? words.RemoveAll : words.Remove, Begin, data ? Pill.Kind.Danger : Pill.Kind.Main);
            c.Children.Add(Row(20, go));
            return c;
        }

        FrameworkElement Removed()
        {
            var c = Column(TextTop - 4);
            c.Children.Add(Head(words.Removed));
            var note = Lead(data ? words.DataGone : words.DataKept);
            note.Margin = new Thickness(0, 6, 0, 0);
            c.Children.Add(note);
            c.Children.Add(Row(26, Main(words.Close, Leave)));
            return c;
        }

        /// <summary>Esc закрывает список языков, возвращает из параметров, а на остальных страницах закрывает окно, если нет работы.</summary>
        public void Escape()
        {
            if (over.Children.Count > 0) Fold();
            else if (Now == Page.Options) Show(Page.Ask);
            else if (Now != Page.Work) Leave();
        }

        /// <summary>Поставить окно в нужное состояние для картинки</summary>
        public void Pose(Page page, double part, string title, string why, bool on)
        {
            trouble = why;
            troubleTitle = title;
            data = on;
            broken = on;
            if (page == Page.Done) { mark.Progress = 1; mark.Fold = 1; }
            if (page == Page.Removed) { mark.Progress = 0; mark.Fold = 0; }
            Show(page, true);
            if (page != Page.Work) return;
            mark.Fold = 0;
            mark.Progress = given.Remove ? 1 - part : part;
            if (part > 0) status.Text = words.Percent(given.Remove ? words.StageRemove : words.StageUnpack, part);
        }

        public Words Words { get { return words; } }
    }
}
