from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage

from app.core.config import get_settings

log = logging.getLogger("structia.mail")


def send_mail(to: str, subject: str, body: str) -> bool:
    """Envía un correo por SMTP. Sin SMTP configurado, lo deja en el log (solo desarrollo)."""
    s = get_settings()
    if not s.smtp_host:
        if s.is_production:
            log.error("SMTP no configurado: no se pudo enviar «%s» a %s", subject, to)
        else:
            log.warning("SMTP no configurado. Correo para %s — %s\n%s", to, subject, body)
        return False
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.smtp_from, to, subject
    msg.set_content(body)
    try:
        with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
            smtp.starttls()
            if s.smtp_user:
                smtp.login(s.smtp_user, s.smtp_password or "")
            smtp.send_message(msg)
        return True
    except Exception:
        log.exception("Error enviando correo a %s", to)
        return False
