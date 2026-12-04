<#ftl output_format="plainText">
<#assign requiredActionsText><#if requiredActions??><#list requiredActions><#items as reqActionItem>${msg("requiredAction.${reqActionItem}")}<#sep>, </#sep></#items></#list></#if></#assign>
${msg("s1ActionsTitle")}

${msg("s1ActionsIntro", realmName, requiredActionsText)}

${link}

${msg("s1ActionsExpiry", linkExpirationFormatter(linkExpiration))}

-- 
SynergyOne ID · ${msg("s1DevelopedBy")} Synergy Informatics Limited
