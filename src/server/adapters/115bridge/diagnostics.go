package main

import (
	"encoding/json"
	"net/url"
	"regexp"
	"strings"

	"github.com/SheltonZhu/115driver/pkg/driver"
	"github.com/go-resty/resty/v2"
)

type responseDiagnostic struct {
	Operation     string           `json:"operation"`
	HTTPStatus    int              `json:"httpStatus"`
	JSON          bool             `json:"json"`
	State         *bool            `json:"state,omitempty"`
	Errno         driver.StringInt `json:"errno"`
	Errcode       driver.StringInt `json:"errcode"`
	ErrorResponse any              `json:"errorResponse,omitempty"`
}

var responseDiagnostics []responseDiagnostic
var diagnosticSecrets []string
var failureMessage string
var sensitiveDiagnosticKey = regexp.MustCompile(`(?i)^(cookie|set-cookie|authorization|proxy-authorization|credentials?|password|passwd|token|access_token|refresh_token|sign|signature|secret|uid|cid|seid)$`)
var credentialAssignment = regexp.MustCompile(`(?i)\b(UID|CID|SEID|access_token|refresh_token|token|password|signature|secret)\s*[=:]\s*[^\s;,"'<>]+`)
var credentialHeader = regexp.MustCompile(`(?im)\b(Cookie|Set-Cookie|Authorization|Proxy-Authorization)\s*:[^\r\n]*`)
var diagnosticURL = regexp.MustCompile(`https?://[^\s"'<>]+`)

func redactText(text string) string {
	for _, secret := range diagnosticSecrets {
		if len(secret) >= 3 {
			text = strings.ReplaceAll(text, secret, "[REDACTED]")
		}
	}
	text = credentialHeader.ReplaceAllString(text, "$1: [REDACTED]")
	text = credentialAssignment.ReplaceAllString(text, "$1=[REDACTED]")
	return diagnosticURL.ReplaceAllStringFunc(text, func(raw string) string {
		u, err := url.Parse(raw)
		if err != nil {
			return raw
		}
		u.User = nil
		u.Fragment = ""
		if u.RawQuery != "" {
			u.RawQuery = "[REDACTED]"
		}
		return u.String()
	})
}

func redactValue(value any) any {
	switch v := value.(type) {
	case string:
		return redactText(v)
	case map[string]any:
		for key, item := range v {
			if sensitiveDiagnosticKey.MatchString(key) {
				v[key] = "[REDACTED]"
			} else {
				v[key] = redactValue(item)
			}
		}
		return v
	case []any:
		for i, item := range v {
			v[i] = redactValue(item)
		}
		return v
	default:
		return value
	}
}

// Keep the entire failed response, redacting credentials before stdout/persistence.
func summarizeResponse(endpoint string, status int, body []byte) responseDiagnostic {
	operation := "other"
	u, err := url.Parse(endpoint)
	if err == nil {
		switch {
		case strings.Contains(u.RawQuery, "add_task_urls"):
			operation = "submit"
		case strings.Contains(u.RawQuery, "task_lists"):
			operation = "tasks"
		case endpoint == driver.ApiUserInfo || strings.Contains(u.Path, "userinfo") || u.Query().Get("ac") == "nav":
			operation = "identity"
		}
	}
	d := responseDiagnostic{Operation: operation, HTTPStatus: status}
	var envelope struct {
		State   *bool            `json:"state"`
		Errno   driver.StringInt `json:"errno"`
		Errcode driver.StringInt `json:"errcode"`
	}
	d.JSON = json.Unmarshal(body, &envelope) == nil
	if d.JSON {
		d.State = envelope.State
		d.Errno = envelope.Errno
		d.Errcode = envelope.Errcode
	}
	if status >= 400 || (d.State != nil && !*d.State) || !d.JSON {
		var value any
		if json.Unmarshal(body, &value) == nil {
			d.ErrorResponse = redactValue(value)
		} else {
			d.ErrorResponse = redactText(string(body))
		}
	}
	return d
}

func observeResponses(c *driver.Pan115Client) {
	c.Client.OnAfterResponse(func(_ *resty.Client, r *resty.Response) error {
		if r != nil && r.Request != nil && len(responseDiagnostics) < 200 {
			responseDiagnostics = append(responseDiagnostics, summarizeResponse(r.Request.URL, r.StatusCode(), r.Body()))
		}
		return nil
	})
}
