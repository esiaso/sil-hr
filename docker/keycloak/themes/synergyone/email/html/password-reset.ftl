<#import "template.ftl" as layout>
<#import "action.ftl" as a>
<@layout.emailLayout>
<@a.action title=msg("s1ResetTitle") intro=msg("s1ResetIntro", realmName) button=msg("s1ResetButton") link=link expiry=msg("s1ResetExpiry", linkExpirationFormatter(linkExpiration)) />
</@layout.emailLayout>
