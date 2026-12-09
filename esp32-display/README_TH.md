# PNG Duty บน ESP32-S3

ใช้กับ Guition JC3248W535C / JC3248W535 แบบ 3.5 นิ้วที่เคยใช้กับ Home One
เฟิร์มแวร์นี้เปิดตารางเวรแนวนอน 480×320 ทันทีที่เชื่อม Wi‑Fi และตั้งเวลาได้ ตัว Mac ใช้หน้าพรีวิว PNG Duty ที่เผยแพร่อยู่สร้าง JPEG จากข้อมูลจริง จอจึงอ่านชื่อภาษาไทยจากภาพได้เต็มจอ

Mac สร้างภาพตอนเริ่มโปรแกรมและที่รอบ 08:00 และ 16:00 น. ตามเวลาไทย ก่อน 08:00 น. ใช้รอบ 16:00 ของวันก่อน ถ้าต้นทางหรือ Wi‑Fi ขัดข้อง จอที่เปิดอยู่คงภาพที่โหลดสำเร็จล่าสุดพร้อมสถานะ และลองใหม่ทุก 30 วินาที

## 1. เตรียม Mac

ติดตั้ง Node.js 20 ขึ้นไปและ Python 3.12 ถ้าใช้ Homebrew ให้ติดตั้งด้วย `brew install node python@3.12` แล้วเปิด Terminal

```sh
git clone --single-branch --branch esp32-display https://github.com/dimimaru/png-duty.git png-duty-esp32
cd png-duty-esp32/esp32-display
npm ci
npx playwright install chromium
python3.12 -m venv ~/png-duty-esphome
~/png-duty-esphome/bin/pip install esphome==2026.11.2
```

## 2. ตั้งค่า Wi‑Fi และเริ่มตัวส่งภาพ

1. ให้ Mac กับ ESP32 อยู่ LAN เดียวกัน โดย ESP32 ใช้ Wi‑Fi 2.4 GHz ดู IP ของ Mac ที่ **System Settings → Wi‑Fi → Details → TCP/IP**
2. ใช้คำสั่งข้างล่างเพื่อสร้างไฟล์ตั้งค่าใหม่หนึ่งครั้ง สคริปต์จะสร้างรหัสแยกสำหรับภาพและ OTA

```sh
umask 077
if [ ! -e secrets.yaml ]; then
  sed -e "s/CHANGE_TO_A_RANDOM_PASSWORD/$(openssl rand -hex 16)/" \
      -e "s/CHANGE_TO_A_RANDOM_TOKEN/$(openssl rand -hex 32)/" \
      secrets.example.yaml > secrets.yaml
fi
open -e secrets.yaml
```

3. ใส่ชื่อและรหัส Wi‑Fi ใน `wifi_ssid` กับ `wifi_password` แล้วเปลี่ยนเฉพาะ IP ใน `duty_image_url` เป็น IP ของ Mac เช่น `http://192.168.1.100:8765/duty.jpg` เก็บไฟล์นี้ไว้กับเครื่อง
4. รันคำสั่งด้านล่าง เมื่อ Terminal แสดง `Roster ready for YYYY-MM-DD (am/pm)` ตัวส่งภาพพร้อมแล้ว ให้เปิด Terminal นี้และให้ Mac ตื่นอยู่ขณะใช้งาน

```sh
caffeinate -i npm start
```

## 3. ลงเฟิร์มแวร์ครั้งแรกผ่าน USB

บันทึกไฟล์ตั้งค่า Home One เดิมไว้ก่อน หากใช้จอตัวเดิม การแฟลชจะสลับจอมาเป็น PNG Duty โดยเฉพาะ เสียบสาย USB ที่ส่งข้อมูล เปิด Terminal อีกหน้าที่โฟลเดอร์ `png-duty-esp32/esp32-display` แล้วรัน

```sh
~/png-duty-esphome/bin/esphome run png-duty-display.yaml
```

เลือกพอร์ต USB เช่น `/dev/cu.usbmodem…` หรือ `/dev/cu.usbserial…` ถ้าโปรแกรมค้างที่ Connecting และบอร์ดมีปุ่ม BOOT/RESET ให้กด BOOT ค้าง แตะ RESET แล้วปล่อย BOOT ก่อนลองแฟลชอีกครั้ง หลังแฟลชสำเร็จ จอจะรีบูต เชื่อม Wi‑Fi และโหลดตารางเอง การอัปเดตเฟิร์มแวร์ครั้งถัดไปใช้คำสั่งเดิมแล้วเลือกพอร์ต OTA เมื่อบอร์ดอยู่ LAN เดียวกันได้

ถ้าจอขึ้น `Roster unavailable - retrying` ให้ดูว่า Terminal แสดง `Roster ready` แล้ว และ IP ของ Mac ตรงกับในไฟล์ตั้งค่า หาก IP เปลี่ยน ให้แก้ไฟล์และลงเฟิร์มแวร์อีกครั้ง

[เปิดหน้าพรีวิวตารางเวร](https://dimimaru.github.io/png-duty/esp32-preview.html)
