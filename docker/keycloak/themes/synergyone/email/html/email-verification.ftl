<#import "template.ftl" as layout>
<#import "action.ftl" as a>
<@layout.emailLayout>
<@a.action title=msg("s1VerifyTitle") intro=msg("s1VerifyIntro", realmName) button=msg("s1VerifyButton") link=link expiry=msg("s1VerifyExpiry", linkExpirationFormatter(linkExpiration)) />
</@layout.emailLayout>
