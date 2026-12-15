# Samsung Tizen Commercial TV Wrapper (`.wgt`)

## Build & Sign `.wgt`
1. Edit `SERVER_ORIGIN` in `index.html` to your production HTTPS URL.
2. Install [Tizen Studio](https://developer.samsung.com/smarttv) with the TV Extensions SDK.
3. Package:
```bash
tizen build-web -- ./tizen-app
tizen package -t wgt -s <your-samsung-cert-profile> -- ./tizen-app/.buildResult
```

## Deploy to Samsung Hospitality TVs
- **Single-TV Test (Dev Mode):** `sdb connect <TV_IP> && sdb install SmartHotelTV.wgt`
- **Hotel Fleet:** Upload `.wgt` via **Samsung LYNK Cloud / LYNK REACH** or USB Cloning, and set **Hospitality Menu (`Mute → 1 → 1 → 9 → Enter`) → Power On Source = Tizen App**.
