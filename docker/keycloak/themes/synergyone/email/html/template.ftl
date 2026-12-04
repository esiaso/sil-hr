<#-- SynergyOne ID email frame. Mail clients block web fonts and remote images, so the
     brand is drawn in text with inline styles: the SynergyOne wordmark, Corporate Navy and
     Suite Blue, and a "Developed by Synergy Informatics" footer. -->
<#macro emailLayout>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    .s1-body a.s1-button { color: #ffffff !important; }
  </style>
</head>
<body class="s1-body" style="margin:0;padding:0;background:#eef2f7;font-family:Inter,'Segoe UI',Roboto,Arial,sans-serif;color:#0f1e33;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
        <tr><td style="height:6px;background:linear-gradient(90deg,#0b65b9,#16345b);background-color:#0b65b9;font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:28px 32px 8px;">
          <div style="font-family:Montserrat,'Segoe UI',Arial,sans-serif;font-weight:700;font-size:22px;color:#16345b;">Synergy<span style="color:#0b65b9;">One</span> ID</div>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">${msg("s1Endorsement")}</div>
        </td></tr>
        <tr><td style="padding:16px 32px 28px;font-size:15px;line-height:1.6;color:#1e293b;">
          <#nested>
        </td></tr>
        <tr><td style="padding:16px 32px 24px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.5;color:#64748b;">
          ${msg("s1SuiteTagline")}<br>
          ${msg("s1DevelopedBy")} <strong style="color:#16345b;">Synergy Informatics Limited</strong>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
</#macro>
