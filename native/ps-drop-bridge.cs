using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace PsDropBridge {
    static class Program {
        [STAThread]
        static void Main(string[] args) {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            int x = -1, y = -1;
            if (args.Length >= 2) {
                int.TryParse(args[0], out x);
                int.TryParse(args[1], out y);
            }
            Application.Run(new DropPillForm(x, y));
        }
    }

    class DropPillForm : Form {
        private bool _hover = false;
        private Point _dragStart;
        private bool _moving = false;

        [DllImport("gdi32.dll")]
        static extern IntPtr CreateRoundRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect, int nWidthEllipse, int nHeightEllipse);

        public DropPillForm(int startX, int startY) {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            AllowDrop = true;
            DoubleBuffered = true;
            Size = new Size(164, 38);
            StartPosition = FormStartPosition.Manual;
            var wa = Screen.PrimaryScreen.WorkingArea;
            Location = (startX >= 0 && startY >= 0) ? new Point(startX, startY) : new Point(wa.Right - 196, wa.Bottom - 76);
            Region = Region.FromHrgn(CreateRoundRectRgn(0, 0, Width, Height, 18, 18));

            DragEnter += OnDragEnter;
            DragLeave += (s, e) => { _hover = false; Invalidate(); };
            DragDrop += OnDragDrop;
            MouseDown += (s, e) => { if (e.Button == MouseButtons.Left) { _moving = true; _dragStart = e.Location; } };
            MouseMove += (s, e) => { if (_moving) { Location = new Point(Location.X + e.X - _dragStart.X, Location.Y + e.Y - _dragStart.Y); } };
            MouseUp += (s, e) => { _moving = false; };
        }

        protected override void OnPaint(PaintEventArgs e) {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            var bg = _hover ? Color.FromArgb(52, 120, 246) : Color.FromArgb(24, 26, 32);
            using (var br = new SolidBrush(bg)) e.Graphics.FillRectangle(br, ClientRectangle);
            using (var pen = new Pen(_hover ? Color.White : Color.FromArgb(95, 165, 250), 1.5f)) {
                e.Graphics.DrawRectangle(pen, 1, 1, Width - 3, Height - 3);
            }
            var text = _hover ? "松开导入画布" : "↙ PS/PPT 拖入此区";
            using (var font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold))
            using (var tbr = new SolidBrush(Color.White)) {
                var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
                e.Graphics.DrawString(text, font, tbr, ClientRectangle, sf);
            }
        }

        private void OnDragEnter(object sender, DragEventArgs e) {
            if (e.Data.GetDataPresent("PNG") ||
                e.Data.GetDataPresent("image/png") ||
                e.Data.GetDataPresent(DataFormats.Bitmap) ||
                e.Data.GetDataPresent(DataFormats.Dib) ||
                e.Data.GetDataPresent(DataFormats.FileDrop)) {
                e.Effect = DragDropEffects.Copy;
                _hover = true;
                Invalidate();
            } else {
                e.Effect = DragDropEffects.None;
            }
        }

        private void OnDragDrop(object sender, DragEventArgs e) {
            _hover = false;
            Invalidate();
            try {
                string outPath = null;
                string stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff");
                string tempPng = Path.Combine(Path.GetTempPath(), "ps_ole_" + stamp + ".png");

                // 1. PNG 流（保留透明通道）
                foreach (var fmt in new[] { "PNG", "image/png" }) {
                    if (e.Data.GetDataPresent(fmt)) {
                        var ms = e.Data.GetData(fmt) as MemoryStream;
                        if (ms != null && ms.Length > 0) {
                            File.WriteAllBytes(tempPng, ms.ToArray());
                            outPath = tempPng;
                            break;
                        }
                    }
                }

                // 2. Windows Bitmap / CF_DIB（Photoshop & PowerPoint 原生拖拽）
                if (outPath == null && e.Data.GetDataPresent(DataFormats.Bitmap)) {
                    var img = e.Data.GetData(DataFormats.Bitmap) as Image;
                    if (img != null) {
                        img.Save(tempPng, ImageFormat.Png);
                        outPath = tempPng;
                    }
                }
                if (outPath == null && e.Data.GetDataPresent(DataFormats.Dib)) {
                    var ms = e.Data.GetData(DataFormats.Dib) as MemoryStream;
                    if (ms != null && ms.Length > 40) {
                        byte[] dib = ms.ToArray();
                        byte[] bmp = WrapDibAsBmp(dib);
                        using (var bms = new MemoryStream(bmp))
                        using (var img = Image.FromStream(bms)) {
                            img.Save(tempPng, ImageFormat.Png);
                            outPath = tempPng;
                        }
                    }
                }

                // 3. 文件路径
                if (outPath == null && e.Data.GetDataPresent(DataFormats.FileDrop)) {
                    var files = e.Data.GetData(DataFormats.FileDrop) as string[];
                    if (files != null && files.Length > 0 && File.Exists(files[0])) {
                        outPath = files[0];
                    }
                }

                if (!string.IsNullOrEmpty(outPath)) {
                    string escaped = outPath.Replace("\\", "\\\\").Replace("\"", "\\\"");
                    Console.Out.WriteLine("{\"ok\":true,\"path\":\"" + escaped + "\"}");
                    Console.Out.Flush();
                }
            } catch (Exception ex) {
                string msg = ex.Message.Replace("\\", "\\\\").Replace("\"", "\\\"");
                Console.Out.WriteLine("{\"ok\":false,\"error\":\"" + msg + "\"}");
                Console.Out.Flush();
            }
        }

        private static byte[] WrapDibAsBmp(byte[] dib) {
            int headerSize = BitConverter.ToInt32(dib, 0);
            int bpp = BitConverter.ToInt16(dib, 14);
            int colors = BitConverter.ToInt32(dib, 32);
            if (colors == 0 && bpp <= 8) colors = 1 << bpp;
            int offset = 14 + headerSize + colors * 4;
            int fileSize = 14 + dib.Length;
            byte[] bmp = new byte[fileSize];
            bmp[0] = (byte)'B'; bmp[1] = (byte)'M';
            Array.Copy(BitConverter.GetBytes(fileSize), 0, bmp, 2, 4);
            Array.Copy(BitConverter.GetBytes(offset), 0, bmp, 10, 4);
            Array.Copy(dib, 0, bmp, 14, dib.Length);
            return bmp;
        }
    }
}
