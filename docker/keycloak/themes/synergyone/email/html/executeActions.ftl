<#outputformat "plainText">
<#assign requiredActionsText><#if requiredActions??><#list requiredActions><#items as reqActionItem>${msg("requiredAction.${reqActionItem}")}<#sep>, </#sep></#items></#list></#if></#assign>
</#outputformat>

<#import "template.ftl" as layout>
<#import "action.ftl" as a>
<@layout.emailLayout>
<@a.action title=msg("s1ActionsTitle") intro=msg("s1ActionsIntro", realmName, requiredActionsText) button=msg("s1ActionsButton") link=link expiry=msg("s1ActionsExpiry", linkExpirationFormatter(linkExpiration)) />
</@layout.emailLayout>
