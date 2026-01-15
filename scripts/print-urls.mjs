import { networkInterfaces } from 'os';

/**
 * Detect LAN IPv4 address for mobile device access
 * Prioritizes en0 (macOS Wi-Fi) but falls back to other interfaces
 */
function getLanIp() {
  const interfaces = networkInterfaces();
  
  // Priority order: en0 (Wi-Fi), en1, then any other
  const priorityInterfaces = ['en0', 'en1', 'eth0', 'wlan0'];
  
  for (const name of priorityInterfaces) {
    const iface = interfaces[name];
    if (iface) {
      const ipv4 = iface.find((addr) => addr.family === 'IPv4' && !addr.internal);
      if (ipv4) {
        return ipv4.address;
      }
    }
  }
  
  // Fallback: find any non-internal IPv4
  for (const [name, iface] of Object.entries(interfaces)) {
    if (!iface) continue;
    const ipv4 = iface.find((addr) => addr.family === 'IPv4' && !addr.internal);
    if (ipv4) {
      return ipv4.address;
    }
  }
  
  return 'localhost';
}

const lanIp = getLanIp();
const clientPort = 5173;
const serverPort = 2567;

console.log('\nPlunder Pals Development URLs\n');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Phone URL:     http://${lanIp}:${clientPort}`);
console.log(`Local URL:     http://localhost:${clientPort}`);
console.log(`Server URL:    ws://${lanIp}:${serverPort}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
