package com.vyora.print;

/** PC test only: runs the real SlipServer; prints received slips as byte counts on stdout. */
public class DesktopRun {
    public static void main(String[] a) throws Exception {
        SlipServer s = new SlipServer(new SlipServer.Sink() {
            public void print(byte[] d) throws Exception {
                if (d.length == 3 && d[0] == 'E') throw new Exception("Printer not reachable - is it on and near the phone?");
                System.out.println("PRINTED " + d.length + " " + d[0] + "," + d[1]);
                System.out.flush();
            }

            public String printerName() {
                return "TestPrinter";
            }
        });
        System.out.println("READY");
        System.out.flush();
        s.serve();
    }
}
