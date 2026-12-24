// Desktop entry point, used only for development; the Android app starts in lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    gbwallet_mobile::run()
}
