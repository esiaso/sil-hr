<#import "field.ftl" as field>
<#import "footer.ftl" as loginFooter>
<#macro username>
  <#assign label>
    <#if !realm.loginWithEmailAllowed>${msg("username")}<#elseif !realm.registrationEmailAsUsername>${msg("usernameOrEmail")}<#else>${msg("email")}</#if>
  </#assign>
  <@field.group name="username" label=label>
    <div class="${properties.kcInputGroup}">
      <div class="${properties.kcInputGroupItemClass} ${properties.kcFill}">
        <span class="${properties.kcInputClass} ${properties.kcFormReadOnlyClass}">
          <input id="kc-attempted-username" value="${auth.attemptedUsername}" readonly>
        </span>
      </div>
      <div class="${properties.kcInputGroupItemClass}">
        <button id="reset-login" class="${properties.kcFormPasswordVisibilityButtonClass} kc-login-tooltip" type="button" 
              aria-label="${msg('restartLoginTooltip')}" onclick="location.href='${url.loginRestartFlowUrl}'">
            <i class="fa-sync-alt fas" aria-hidden="true"></i>
            <span class="kc-tooltip-text">${msg("restartLoginTooltip")}</span>
        </button>
      </div>
    </@field.group>
</#macro>

<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<!DOCTYPE html>
<html class="${properties.kcHtmlClass!}"<#if realm.internationalizationEnabled> lang="${locale.currentLanguageTag}" dir="${(locale.rtl)?then('rtl','ltr')}"</#if>>

<head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
    <meta name="robots" content="noindex, nofollow">

    <#if properties.meta?has_content>
        <#list properties.meta?split(' ') as meta>
            <meta name="${meta?split('==')[0]}" content="${meta?split('==')[1]}"/>
        </#list>
    </#if>
    <title>${msg("loginTitle",(realm.displayName!''))}</title>
    <link rel="icon" type="image/png" href="${url.resourcesPath}/img/favicon.png" />
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <#if properties.stylesCommon?has_content>
        <#list properties.stylesCommon?split(' ') as style>
            <link href="${url.resourcesCommonPath}/${style}" rel="stylesheet" />
        </#list>
    </#if>
    <#if properties.styles?has_content>
        <#list properties.styles?split(' ') as style>
            <link href="${url.resourcesPath}/${style}" rel="stylesheet" />
        </#list>
    </#if>
    <script type="importmap">
        {
            "imports": {
                "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js"
            }
        }
    </script>
    <#if properties.scripts?has_content>
        <#list properties.scripts?split(' ') as script>
            <script src="${url.resourcesPath}/${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <#if scripts??>
        <#list scripts as script>
            <script src="${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <script type="module" src="${url.resourcesPath}/js/passwordVisibility.js"></script>
    <script type="module">
        import { startSessionPolling } from "${url.resourcesPath}/js/authChecker.js";

        startSessionPolling(
            "${url.ssoLoginInOtherTabsUrl?no_esc}"
        );

        const DARK_MODE_CLASS = "pf-v5-theme-dark";
        const mediaQuery =window.matchMedia("(prefers-color-scheme: dark)");
        updateDarkMode(mediaQuery.matches);
        mediaQuery.addEventListener("change", (event) =>
          updateDarkMode(event.matches),
        );
        function updateDarkMode(isEnabled) {
          const { classList } = document.documentElement;
          if (isEnabled) {
            classList.add(DARK_MODE_CLASS);
          } else {
            classList.remove(DARK_MODE_CLASS);
          }
        }
    </script>
</head>

<body id="keycloak-bg" class="${properties.kcBodyClass!} s1-body">

<#-- SynergyOne suite sign-in, laid out like SupplyTrack and PeopleTrack: the form on the
     left, the suite panel on the right (hidden on phones). -->
<div class="s1-page">
  <div class="s1-card">
    <div class="s1-form-col">
      <header id="kc-header" class="s1-brand">
        <img class="s1-brand-icon" src="${url.resourcesPath}/img/synergyone-icon.png" alt="" aria-hidden="true">
        <div class="s1-brand-text">
          <div class="s1-wordmark">Synergy<span class="s1-one">One</span> <span class="s1-id">ID</span></div>
          <div class="s1-endorse">${msg("s1Endorsement")}</div>
        </div>
      </header>
        <main class="${properties.kcLoginMain!} s1-main">
          <div class="${properties.kcLoginMainHeader!}">
            <h1 class="${properties.kcLoginMainTitle!}" id="kc-page-title"><#nested "header"></h1>
            <#if realm.internationalizationEnabled  && locale.supported?size gt 1>
            <div class="${properties.kcLoginMainHeaderUtilities!}">
              <div class="${properties.kcInputClass!}">
                <select
                  aria-label="${msg("languages")}"
                  id="login-select-toggle"
                  onchange="if (this.value) window.location.href=this.value"
                >
                  <#list locale.supported?sort_by("label") as l>
                    <option
                      value="${l.url}"
                      ${(l.languageTag == locale.currentLanguageTag)?then('selected','')}
                    >
                      ${l.label}
                    </option>
                  </#list>
                </select>
                <span class="${properties.kcFormControlUtilClass}">
                  <span class="${properties.kcFormControlToggleIcon!}">
                    <svg
                      class="pf-v5-svg"
                      viewBox="0 0 320 512"
                      fill="currentColor"
                      aria-hidden="true"
                      role="img"
                      width="1em"
                      height="1em"
                    >
                      <path
                        d="M31.3 192h257.3c17.8 0 26.7 21.5 14.1 34.1L174.1 354.8c-7.8 7.8-20.5 7.8-28.3 0L17.2 226.1C4.6 213.5 13.5 192 31.3 192z"
                      >
                      </path>
                    </svg>
                  </span>
                </span>
              </div>
            </div>
            </#if>
          </div>
          <div class="${properties.kcLoginMainBody!}">
            <#if !(auth?has_content && auth.showUsername() && !auth.showResetCredentials())>
                <#if displayRequiredFields>
                    <div class="${properties.kcContentWrapperClass!}">
                        <div class="${properties.kcLabelWrapperClass!} subtitle">
                            <span class="${properties.kcInputHelperTextItemTextClass!}">
                              <span class="${properties.kcInputRequiredClass!}">*</span> ${msg("requiredFields")}
                            </span>
                        </div>
                    </div>
                </#if>
            <#else>
                <#if displayRequiredFields>
                    <div class="${properties.kcContentWrapperClass!}">
                        <div class="${properties.kcLabelWrapperClass!} subtitle">
                            <span class="${properties.kcInputHelperTextItemTextClass!}">
                              <span class="${properties.kcInputRequiredClass!}">*</span> ${msg("requiredFields")}
                            </span>
                        </div>
                        <div class="${properties.kcFormClass} ${properties.kcContentWrapperClass}">
                            <#nested "show-username">
                            <@username />
                        </div>
                    </div>
                <#else>
                    <div class="${properties.kcFormClass} ${properties.kcContentWrapperClass}">
                      <#nested "show-username">
                      <@username />
                    </div>
                </#if>
            </#if>

            <#-- App-initiated actions should not see warning messages about the need to complete the action -->
            <#-- during login.                                                                               -->
            <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
                <div class="${properties.kcAlertClass!} pf-m-${(message.type = 'error')?then('danger', message.type)}">
                    <div class="${properties.kcAlertIconClass!}">
                        <#if message.type = 'success'><span class="${properties.kcFeedbackSuccessIcon!}"></span></#if>
                        <#if message.type = 'warning'><span class="${properties.kcFeedbackWarningIcon!}"></span></#if>
                        <#if message.type = 'error'><span class="${properties.kcFeedbackErrorIcon!}"></span></#if>
                        <#if message.type = 'info'><span class="${properties.kcFeedbackInfoIcon!}"></span></#if>
                    </div>
                    <span class="${properties.kcAlertTitleClass!} kc-feedback-text">${kcSanitize(message.summary)?no_esc}</span>
                </div>
            </#if>

            <#nested "form">

            <#if auth?has_content && auth.showTryAnotherWayLink()>
              <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post" novalidate="novalidate">
                  <input type="hidden" name="tryAnotherWay" value="on"/>
                  <a id="try-another-way" href="javascript:document.forms['kc-select-try-another-way-form'].requestSubmit()"
                      class="${properties.kcButtonSecondaryClass} ${properties.kcButtonBlockClass} ${properties.kcMarginTopClass}">
                        ${kcSanitize(msg("doTryAnotherWay"))?no_esc}
                  </a>
              </form>
            </#if>

            <#if displayInfo>
              <div id="kc-info" class="${properties.kcSignUpClass!}">
                  <div id="kc-info-wrapper" class="${properties.kcInfoAreaWrapperClass!}">
                      <#nested "info">
                  </div>
              </div>
            </#if>
          </div>
          <div class="pf-v5-c-login__main-footer">
            <#nested "socialProviders">
          </div>
        </main>
      <@loginFooter.content/>
      <div class="s1-dev">
        <span>${msg("s1DevelopedBy")}</span>
        <span class="s1-dev-tile"><img src="${url.resourcesPath}/img/synergy-informatics-logo.png" alt="Synergy Informatics Limited"></span>
      </div>
    </div>

    <aside class="s1-hero" aria-hidden="true">
      <div class="s1-hero-top">
        <div class="s1-wordmark s1-inverse">Synergy<span class="s1-one">One</span></div>
        <div class="s1-suite-label">Application Suite</div>
      </div>
      <div class="s1-hero-mid">
        <p class="s1-hero-title">${msg("s1HeroTitle")}</p>
        <p class="s1-hero-sub">${msg("s1HeroSub")}</p>
        <ul class="s1-apps">
              <li><span class="s1-dot" style="background:#0E7490"></span>CliniTrack</li>
              <li><span class="s1-dot" style="background:#16A34A"></span>SupplyTrack</li>
              <li><span class="s1-dot" style="background:#7C3AED"></span>LabTrack</li>
              <li><span class="s1-dot" style="background:#D97706"></span>PeopleTrack</li>
              <li><span class="s1-dot" style="background:#2563EB"></span>RadTrack</li>
              <li><span class="s1-dot" style="background:#BE185D"></span>FinTrack</li>
              <li><span class="s1-dot" style="background:#047857"></span>PharmTrack</li>
              <li><span class="s1-dot" style="background:#9F1239"></span>OncoTrack</li>
        </ul>
      </div>
      <p class="s1-hero-foot">${msg("s1SuiteTagline")}</p>
    </aside>
  </div>
</div>
</body>
</html>
</#macro>
