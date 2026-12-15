package com.smarthoteltv.kiosk

import android.app.admin.DeviceAdminReceiver

/**
 * Device admin component of the kiosk. It does nothing on its own: it exists so the box can be
 * made device owner (`dpm set-device-owner com.smarthoteltv.kiosk/.KioskAdminReceiver`, see
 * provision.sh), which is what allows the kiosk to clear the streaming apps' data at checkout.
 */
class KioskAdminReceiver : DeviceAdminReceiver()
