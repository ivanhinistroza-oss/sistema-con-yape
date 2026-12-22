// Ayudante de impresora — Sistema con Yape (Windows)
// Windows no deja que el navegador use por USB una ticketera que ya tiene controlador. Este programa, sin
// ventana, recibe el ticket de la app en 127.0.0.1:17980 (solo esta computadora) y lo manda tal cual a la
// impresora instalada en Windows. Solo acepta pedidos de la página de Sistema con Yape.
// Doble clic = instalar / quitar. /servir = atender. /pruebas = además acepta http://localhost:8769.
// Compilar: ayudante-impresora/compilar.ps1
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Ayudante de impresora - Sistema con Yape")]
[assembly: AssemblyProduct("Sistema con Yape")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Ayudante {
  const int PUERTO = 17980;
  const int MAX_CUERPO = 2 * 1024 * 1024;
  const string TITULO = "Sistema con Yape";
  const string CLAVE_RUN = @"Software\Microsoft\Windows\CurrentVersion\Run";
  const string NOMBRE_RUN = "SistemaConYapeImpresora";
  const string SALIR = @"Local\SistemaConYapeImpresoraSalir";
  static readonly List<string> Origenes = new List<string> { "https://ivanhinistroza-oss.github.io" };

  static string Carpeta { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SistemaConYape"); } }
  static string Instalado { get { return Path.Combine(Carpeta, "AyudanteImpresora.exe"); } }

  [STAThread]
  static void Main(string[] args) {
    if (Array.IndexOf(args, "/pruebas") >= 0) Origenes.Add("http://localhost:8769");
    if (Array.IndexOf(args, "/servir") >= 0) { Servir(); return; }
    Application.EnableVisualStyles();
    try {
      if (Registrado()) {
        DialogResult r = MessageBox.Show("El ayudante de impresora ya está instalado.\n\nSí = instalarlo de nuevo\nNo = quitarlo de esta computadora", TITULO, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
        if (r == DialogResult.Yes) Instalar();
        else if (r == DialogResult.No) Quitar();
      } else if (MessageBox.Show("Esto permite que Sistema con Yape imprima directo en la ticketera de esta computadora.\n\nSe abrirá solo al prender la computadora. ¿Instalarlo?", TITULO, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) == DialogResult.OK) Instalar();
    } catch (Exception e) { MessageBox.Show("No se pudo completar: " + e.Message, TITULO, MessageBoxButtons.OK, MessageBoxIcon.Error); }
  }

  // ---------- Instalar / quitar (solo para el usuario de Windows actual; no pide administrador) ----------
  static bool Registrado() {
    using (RegistryKey k = Registry.CurrentUser.OpenSubKey(CLAVE_RUN)) return k != null && k.GetValue(NOMBRE_RUN) != null;
  }
  static void Instalar() {
    Detener();
    Directory.CreateDirectory(Carpeta);
    string yo = Application.ExecutablePath;
    if (!string.Equals(yo, Instalado, StringComparison.OrdinalIgnoreCase)) Copiar(yo, Instalado);
    using (RegistryKey k = Registry.CurrentUser.CreateSubKey(CLAVE_RUN)) k.SetValue(NOMBRE_RUN, "\"" + Instalado + "\" /servir");
    System.Diagnostics.Process.Start(Instalado, "/servir");
    MessageBox.Show("Listo. Ahora vuelve a Sistema con Yape y toca «Impresora» → «USB».", TITULO, MessageBoxButtons.OK, MessageBoxIcon.Information);
  }
  static void Copiar(string de, string a) {
    for (int i = 0; ; i++) {
      try { File.Copy(de, a, true); return; }
      catch (IOException) { if (i >= 20) throw; Thread.Sleep(150); } // el anterior se está cerrando
    }
  }
  static void Quitar() {
    Detener();
    using (RegistryKey k = Registry.CurrentUser.OpenSubKey(CLAVE_RUN, true)) if (k != null) k.DeleteValue(NOMBRE_RUN, false);
    for (int i = 0; i < 20; i++) { try { File.Delete(Instalado); break; } catch { Thread.Sleep(150); } }
    MessageBox.Show("El ayudante de impresora se quitó de esta computadora.", TITULO, MessageBoxButtons.OK, MessageBoxIcon.Information);
  }
  static void Detener() {
    EventWaitHandle ev;
    if (EventWaitHandle.TryOpenExisting(SALIR, out ev)) { ev.Set(); ev.Close(); Thread.Sleep(400); }
  }

  // ---------- Atender a la app ----------
  static void Servir() {
    bool nuevo;
    EventWaitHandle salir = new EventWaitHandle(false, EventResetMode.ManualReset, SALIR, out nuevo);
    if (!nuevo) return; // ya hay uno atendiendo
    TcpListener oido = new TcpListener(IPAddress.Loopback, PUERTO);
    try { oido.Start(); } catch (SocketException) { return; }
    Thread t = new Thread(delegate() {
      while (true) {
        TcpClient c;
        try { c = oido.AcceptTcpClient(); } catch { return; }
        ThreadPool.QueueUserWorkItem(delegate { Atender(c); });
      }
    });
    t.IsBackground = true; t.Start();
    salir.WaitOne();
    oido.Stop();
  }

  static void Atender(TcpClient c) {
    using (c) {
      try {
        c.ReceiveTimeout = 10000; c.SendTimeout = 10000;
        NetworkStream s = c.GetStream();
        string cab = LeerCabecera(s);
        if (cab == null) return;
        string[] lineas = cab.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        string[] pedido = lineas[0].Split(' ');
        if (pedido.Length < 2) return;
        Dictionary<string, string> h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < lineas.Length; i++) { int p = lineas[i].IndexOf(':'); if (p > 0) h[lineas[i].Substring(0, p).Trim()] = lineas[i].Substring(p + 1).Trim(); }
        string origen = h.ContainsKey("Origin") ? h["Origin"] : "";
        string host = h.ContainsKey("Host") ? h["Host"] : "";
        if (!Origenes.Contains(origen) || host != "127.0.0.1:" + PUERTO) { Responder(s, 403, "{\"error\":\"No permitido\"}", null); return; }
        string metodo = pedido[0], ruta = pedido[1], consulta = "";
        int q = ruta.IndexOf('?'); if (q >= 0) { consulta = ruta.Substring(q + 1); ruta = ruta.Substring(0, q); }
        if (metodo == "OPTIONS") { Responder(s, 204, "", origen); return; }
        if (metodo == "GET" && ruta == "/impresoras") { Responder(s, 200, ListaJson(), origen); return; }
        if (metodo == "POST" && ruta == "/imprimir") {
          int largo;
          if (!h.ContainsKey("Content-Length") || !int.TryParse(h["Content-Length"], out largo) || largo <= 0 || largo > MAX_CUERPO) { Responder(s, 400, "{\"error\":\"Ticket vacío o muy grande\"}", origen); return; }
          byte[] datos = new byte[largo];
          for (int n = 0; n < largo; ) { int r = s.Read(datos, n, largo - n); if (r <= 0) return; n += r; }
          string nombre = consulta.StartsWith("impresora=") ? Uri.UnescapeDataString(consulta.Substring(10)) : "";
          string error = Imprimir(nombre, datos);
          Responder(s, error == null ? 200 : 409, error == null ? "{\"ok\":true}" : "{\"error\":" + Json(error) + "}", origen);
          return;
        }
        Responder(s, 404, "{\"error\":\"No existe\"}", origen);
      } catch { }
    }
  }
  static string LeerCabecera(NetworkStream s) {
    List<byte> b = new List<byte>();
    while (b.Count < 16384) {
      int x = s.ReadByte(); if (x < 0) return null;
      b.Add((byte)x); int n = b.Count;
      if (n >= 4 && b[n - 4] == 13 && b[n - 3] == 10 && b[n - 2] == 13 && b[n - 1] == 10) return Encoding.ASCII.GetString(b.ToArray(), 0, n - 4);
    }
    return null;
  }
  static void Responder(NetworkStream s, int codigo, string json, string origen) {
    byte[] cuerpo = Encoding.UTF8.GetBytes(json);
    StringBuilder r = new StringBuilder("HTTP/1.1 " + codigo + " " + (codigo < 300 ? "OK" : "Error") + "\r\nConnection: close\r\nCache-Control: no-store\r\nVary: Origin\r\n");
    if (origen != null) r.Append("Access-Control-Allow-Origin: " + origen + "\r\nAccess-Control-Allow-Methods: GET, POST\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\nAccess-Control-Max-Age: 600\r\n");
    if (codigo != 204) r.Append("Content-Type: application/json; charset=utf-8\r\nContent-Length: " + cuerpo.Length + "\r\n");
    byte[] cab = Encoding.ASCII.GetBytes(r.Append("\r\n").ToString());
    s.Write(cab, 0, cab.Length); s.Write(cuerpo, 0, cuerpo.Length); s.Flush();
  }
  static string Json(string t) {
    StringBuilder r = new StringBuilder("\"");
    foreach (char ch in t ?? "") { if (ch == '"' || ch == '\\') r.Append('\\').Append(ch); else if (ch < 32) r.Append(' '); else r.Append(ch); }
    return r.Append('"').ToString();
  }

  // ---------- Impresoras de Windows ----------
  class Impresora { public string Nombre, Puerto; public bool Apagada; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct INFO2 {
    public string Servidor, Nombre, Compartida, Puerto, Controlador, Comentario, Lugar;
    public IntPtr DevMode; public string Separador, Procesador, Tipo, Parametros; public IntPtr Seguridad;
    public uint Atributos, Prioridad, PrioridadDef, Desde, Hasta, Estado, Trabajos, Ppm;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  class DOC1 { public string Nombre; public string Archivo; public string Tipo; }

  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool EnumPrinters(uint f, string n, uint nivel, IntPtr b, uint cb, out uint nec, out uint cant);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern uint StartDocPrinter(IntPtr h, int nivel, [In] DOC1 d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int escritos);

  static List<Impresora> Lista() {
    List<Impresora> r = new List<Impresora>();
    uint nec, cant;
    EnumPrinters(6, null, 2, IntPtr.Zero, 0, out nec, out cant); // 6 = locales + conectadas
    if (nec == 0) return r;
    IntPtr b = Marshal.AllocHGlobal((int)nec);
    try {
      if (!EnumPrinters(6, null, 2, b, nec, out nec, out cant)) return r;
      int paso = Marshal.SizeOf(typeof(INFO2));
      for (int i = 0; i < cant; i++) {
        INFO2 p = (INFO2)Marshal.PtrToStructure(new IntPtr(b.ToInt64() + (long)i * paso), typeof(INFO2));
        // 0x400 = Windows la marca «sin conexión»; 0x80 = estado sin conexión
        r.Add(new Impresora { Nombre = p.Nombre, Puerto = p.Puerto ?? "", Apagada = (p.Atributos & 0x400) != 0 || (p.Estado & 0x80) != 0 });
      }
    } finally { Marshal.FreeHGlobal(b); }
    return r;
  }
  static string ListaJson() {
    StringBuilder r = new StringBuilder("{\"version\":1,\"impresoras\":[");
    int n = 0;
    foreach (Impresora p in Lista()) r.Append(n++ > 0 ? "," : "").Append("{\"nombre\":" + Json(p.Nombre) + ",\"puerto\":" + Json(p.Puerto) + ",\"apagada\":" + (p.Apagada ? "true" : "false") + "}");
    return r.Append("]}").ToString();
  }
  // null = enviado; si no, el motivo
  static string Imprimir(string nombre, byte[] datos) {
    Impresora p = Lista().Find(delegate(Impresora x) { return x.Nombre == nombre; });
    if (p == null) return "La impresora «" + nombre + "» ya no está en Windows. Vuelve a elegirla en «Impresora».";
    if (p.Apagada) return "La ticketera está apagada o desconectada. Revisa el cable y que esté prendida.";
    IntPtr h;
    if (!OpenPrinter(nombre, out h, IntPtr.Zero)) return "Windows no dejó usar la impresora.";
    try {
      DOC1 d = new DOC1 { Nombre = "Ticket - Sistema con Yape", Tipo = "RAW" };
      if (StartDocPrinter(h, 1, d) == 0) return "Windows no aceptó el ticket.";
      bool bien = StartPagePrinter(h);
      for (int i = 0; bien && i < datos.Length; ) {
        byte[] trozo = new byte[Math.Min(4096, datos.Length - i)];
        Array.Copy(datos, i, trozo, 0, trozo.Length);
        int esc; bien = WritePrinter(h, trozo, trozo.Length, out esc) && esc > 0; i += esc;
      }
      EndPagePrinter(h); EndDocPrinter(h);
      return bien ? null : "No se pudo mandar el ticket completo a la impresora.";
    } finally { ClosePrinter(h); }
  }
}
