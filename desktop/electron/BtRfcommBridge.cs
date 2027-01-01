// Pont Bluetooth RFCOMM (Windows) pour KI-MOBILE.
// Compile à la demande par electron/bt-bridge.ts avec csc.exe (.NET Framework 4.x, C# 5), sans dépendance externe.
//
// Rôle : écoute sur un service RFCOMM et relie les octets au serveur TCP local de PairingServer
// (127.0.0.1:<port>), qui réutilise ainsi tout le protocole d'appairage/session existant.
// Sortie stdout : "READY <MAC> <CANAL>" puis "CONNECTED" / "DISCONNECTED".
using System;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

internal static class BtRfcommBridge
{
    private const int AF_BTH = 32;
    private const int SOCK_STREAM = 1;
    private const int BTHPROTO_RFCOMM = 3;
    private static readonly Guid SERVICE_UUID = new Guid("7b6f2f6a-5f8d-4d8f-9a2f-1a2b3c4d5e61");

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct BLUETOOTH_FIND_RADIO_PARAMS
    {
        public int dwSize;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct BLUETOOTH_RADIO_INFO
    {
        public uint dwSize;
        public ulong address;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 248)]
        public string szName;
        public uint ltcClass;
        public uint ulSdpHandle;
        public uint dwHciVer;
        public ushort wHciRev;
        public ushort wLmpVer;
        public uint lmpSubver;
        public ushort wManufacturerId;
    }

    // ws2bth.h : SOCKADDR_BTH est compilé sous #pragma pack(1) (30 octets).
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct SOCKADDR_BTH
    {
        public ushort addressFamily;
        public ulong btAddr;
        public Guid serviceClassId;
        public uint port;
    }

    [DllImport("bthprops.cpl", ExactSpelling = true)]
    private static extern IntPtr BluetoothFindFirstRadio(ref BLUETOOTH_FIND_RADIO_PARAMS pParams, out IntPtr phRadio);

    // Retourne un code ERROR_SUCCESS (0), pas un BOOL Win32.
    [DllImport("bthprops.cpl", ExactSpelling = true)]
    private static extern uint BluetoothGetRadioInfo(IntPtr hRadio, ref BLUETOOTH_RADIO_INFO pInfo);

    [DllImport("bthprops.cpl", ExactSpelling = true)]
    private static extern bool BluetoothFindRadioClose(IntPtr hRadio);

    [StructLayout(LayoutKind.Sequential)]
    private struct WSADATA
    {
        public ushort wVersion;
        public ushort wHighVersion;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)]
        public string szDescription;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)]
        public string szSystemStatus;
        public ushort wMaxSockets;
        public ushort wMaxUdpDg;
        public IntPtr lpVendorInfo;
    }

    [DllImport("ws2_32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
    private static extern int WSAStartup(ushort wVersionRequested, out WSADATA lpWSAData);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int WSACleanup();

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern IntPtr socket(int af, int type, int protocol);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int bind(IntPtr s, ref SOCKADDR_BTH addr, int namelen);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int getsockname(IntPtr s, ref SOCKADDR_BTH addr, ref int namelen);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int listen(IntPtr s, int backlog);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern IntPtr accept(IntPtr s, IntPtr addr, IntPtr addrlen);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int closesocket(IntPtr s);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int recv(IntPtr s, byte[] buf, int len, int flags);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int send(IntPtr s, byte[] buf, int len, int flags);

    [DllImport("ws2_32.dll", SetLastError = true)]
    private static extern int shutdown(IntPtr s, int how);

    /** Flux en lecture/écriture sur un socket RFCOMM brut (recv/send Winsock). */
    private sealed class RfcommStream : Stream
    {
        private readonly IntPtr _socket;
        private bool _closed;

        public RfcommStream(IntPtr socket) { _socket = socket; }

        public override bool CanRead { get { return !_closed; } }
        public override bool CanWrite { get { return !_closed; } }
        public override bool CanSeek { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } }
        public override long Position
        {
            get { throw new NotSupportedException(); }
            set { throw new NotSupportedException(); }
        }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) { throw new NotSupportedException(); }
        public override void SetLength(long value) { throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count)
        {
            if (_closed) return 0;
            if (offset == 0)
            {
                int direct = recv(_socket, buffer, count, 0);
                return direct > 0 ? direct : 0;
            }
            byte[] tmp = new byte[count];
            int n = recv(_socket, tmp, count, 0);
            if (n <= 0) return 0;
            Buffer.BlockCopy(tmp, 0, buffer, offset, n);
            return n;
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            if (_closed) throw new IOException("Socket RFCOMM ferme.");
            byte[] tmp = new byte[count];
            Buffer.BlockCopy(buffer, offset, tmp, 0, count);
            int done = 0;
            while (done < count)
            {
                int remaining = count - done;
                int n = send(_socket, tmp, remaining, 0);
                if (n <= 0) throw new IOException("send(RFCOMM) a echoue : " + Marshal.GetLastWin32Error());
                done += n;
                if (done < count) Buffer.BlockCopy(tmp, n, tmp, 0, count - done);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (!_closed)
            {
                _closed = true;
                shutdown(_socket, 2); // SD_BOTH
                closesocket(_socket);
            }
            base.Dispose(disposing);
        }
    }

    private static bool TryGetLocalRadio(out ulong address)
    {
        address = 0;
        BLUETOOTH_FIND_RADIO_PARAMS find = new BLUETOOTH_FIND_RADIO_PARAMS();
        find.dwSize = Marshal.SizeOf(typeof(BLUETOOTH_FIND_RADIO_PARAMS));
        IntPtr radio;
        IntPtr handle = BluetoothFindFirstRadio(ref find, out radio);
        if (handle == IntPtr.Zero) return false;
        try
        {
            // Windows attend dwSize = 520 octets (BLUETOOTH_RADIO_INFO tel que défini dans BluetoothAPIs.h).
            BLUETOOTH_RADIO_INFO info = new BLUETOOTH_RADIO_INFO();
            info.dwSize = 520;
            uint err = BluetoothGetRadioInfo(radio, ref info);
            if (err == 0)
            {
                address = info.address;
                return true;
            }
            Console.Error.WriteLine("BluetoothGetRadioInfo a echoue : " + err);
            return false;
        }
        finally
        {
            BluetoothFindRadioClose(handle);
        }
    }

    private static string FormatMac(ulong address)
    {
        // BLUETOOTH_RADIO_INFO.address stocke les 6 octets du MAC en ordre little-endian (LSB = premier octet).
        // L'affichage standard Bluetooth est l'inverse (MSB en premier, ex. DC:4B:A1:19:34:55).
        byte[] bytes = BitConverter.GetBytes(address);
        return string.Join(":", bytes.Take(6).Reverse().Select(b => b.ToString("X2")).ToArray());
    }

    private static ulong ParseMac(string mac)
    {
        byte[] bytes = mac.Split(':').Select(s => Convert.ToByte(s, 16)).ToArray();
        ulong value = 0;
        for (int i = 0; i < 6; i++) value |= ((ulong)bytes[i]) << (8 * i);
        return value;
    }

    private static void Pump(Stream input, Stream output)
    {
        byte[] buffer = new byte[8192];
        while (true)
        {
            int n = input.Read(buffer, 0, buffer.Length);
            if (n <= 0) break;
            output.Write(buffer, 0, n);
            try { output.Flush(); } catch { }
        }
    }

    private static int Main(string[] args)
    {
        int localPort = 18766;
        if (args.Length >= 2 && args[0] == "--local-port") int.TryParse(args[1], out localPort);

        WSADATA wsa;
        if (WSAStartup(0x0202, out wsa) != 0)
        {
            Console.Error.WriteLine("WSAStartup a echoue.");
            return 1;
        }

        ulong radioAddress;
        if (!TryGetLocalRadio(out radioAddress))
        {
            Console.Error.WriteLine("Aucun adaptateur Bluetooth detecte sur ce PC.");
            return 2;
        }
        string mac = FormatMac(radioAddress);

        IntPtr server = socket(AF_BTH, SOCK_STREAM, BTHPROTO_RFCOMM);
        if (server == IntPtr.Zero || server == new IntPtr(-1))
        {
            Console.Error.WriteLine("socket(AF_BTH) a echoue : " + Marshal.GetLastWin32Error());
            return 3;
        }

        // Les canaux 1..3 sont réservés ; BT_PORT_ANY (0) ne renvoie pas de canal exploitable
        // avec getsockname sur Windows : on prend le premier canal libre de 4 à 30.
        SOCKADDR_BTH addr = new SOCKADDR_BTH();
        addr.addressFamily = AF_BTH;
        addr.btAddr = 0; // n'importe quel adaptateur local
        addr.serviceClassId = SERVICE_UUID;
        bool bound = false;
        for (uint channel = 4; channel <= 30; channel++)
        {
            addr.port = channel;
            if (bind(server, ref addr, Marshal.SizeOf(typeof(SOCKADDR_BTH))) == 0)
            {
                bound = true;
                break;
            }
        }
        if (!bound)
        {
            Console.Error.WriteLine("bind(AF_BTH) a echoue sur les canaux 4..30 : " + Marshal.GetLastWin32Error());
            closesocket(server);
            return 4;
        }
        int len = Marshal.SizeOf(typeof(SOCKADDR_BTH));
        if (getsockname(server, ref addr, ref len) != 0)
        {
            Console.Error.WriteLine("getsockname(AF_BTH) a echoue : " + Marshal.GetLastWin32Error());
            closesocket(server);
            return 5;
        }
        if (listen(server, 1) != 0)
        {
            Console.Error.WriteLine("listen(AF_BTH) a echoue : " + Marshal.GetLastWin32Error());
            closesocket(server);
            return 6;
        }

        Console.WriteLine("READY " + mac + " " + addr.port);
        Console.Out.Flush();

        while (true)
        {
            IntPtr client = accept(server, IntPtr.Zero, IntPtr.Zero);
            if (client == IntPtr.Zero || client == new IntPtr(-1)) break;

            try
            {
                using (RfcommStream bt = new RfcommStream(client))
                using (TcpClient tcp = new TcpClient("127.0.0.1", localPort))
                using (NetworkStream local = tcp.GetStream())
                {
                    Console.WriteLine("CONNECTED");
                    Console.Out.Flush();
                    Task toLocal = Task.Factory.StartNew(delegate
                    {
                        try { Pump(bt, local); } catch { }
                        try { local.Close(); } catch { }
                        try { bt.Close(); } catch { }
                    });
                    Task toBt = Task.Factory.StartNew(delegate
                    {
                        try { Pump(local, bt); } catch { }
                        try { bt.Close(); } catch { }
                        try { local.Close(); } catch { }
                    });
                    Task.WaitAll(toLocal, toBt);
                    Console.WriteLine("DISCONNECTED");
                    Console.Out.Flush();
                }
            }
            catch (Exception e)
            {
                Console.Error.WriteLine("Session RFCOMM : " + e.Message);
                Console.WriteLine("DISCONNECTED");
                Console.Out.Flush();
            }
        }
        closesocket(server);
        WSACleanup();
        return 0;
    }
}
