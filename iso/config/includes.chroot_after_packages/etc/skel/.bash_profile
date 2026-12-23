# SkyOS: no tty1 abre o SKYPRO em tela cheia (Cage); no tty2 abre o gerenciador de Wi-Fi.
if [ -z "${WAYLAND_DISPLAY:-}" ]; then
	case "$(tty)" in
		/dev/tty1) sway -c /etc/skyos/sway.conf || exec cage -d -s -- /usr/local/bin/skyos-session ;;
		/dev/tty2) exec /usr/local/bin/skyos-wifi ;;
	esac
fi
