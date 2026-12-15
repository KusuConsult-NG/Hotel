# LG webOS Commercial TV Wrapper (`.ipk`)

## Build `.ipk`
1. Edit `SERVER_ORIGIN` in `index.html` to your production HTTPS URL.
2. Install the official LG webOS CLI:
```bash
npm install -g @webos-tools/cli
ares-package ./webos-app
```
This outputs `com.kusuconsult.smarthoteltv_1.0.0_all.ipk`.

## Deploy to LG Hospitality TVs
- **Single-TV Test (Dev Mode):** `ares-install -d <tv-name> com.kusuconsult.smarthoteltv_1.0.0_all.ipk`
- **Hotel Fleet:** Upload `.ipk` via **LG Pro:Centric Direct / Pro:Centric Cloud** (or USB Menu: hold `Settings → 1105 → OK`) and set it as the **Power-On Startup Application**.
