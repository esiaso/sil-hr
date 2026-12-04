<#-- One call to action: a heading, a sentence, a Suite Blue button and when the link expires. -->
<#macro action title intro button link expiry>
<p style="margin:0 0 16px;font-size:20px;font-weight:700;color:#16345b;">${title}</p>
<p style="margin:0 0 20px;">${intro}</p>
<p style="margin:0 0 20px;"><a class="s1-button" href="${link}" style="display:inline-block;background:#0b65b9;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px;">${button}</a></p>
<p style="margin:0 0 8px;color:#64748b;font-size:13px;">${expiry}</p>
</#macro>
