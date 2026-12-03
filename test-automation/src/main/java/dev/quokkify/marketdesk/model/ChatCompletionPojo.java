package dev.quokkify.marketdesk.model;

import java.util.List;

import dev.quokkify.util.JsonConverter;

// The smallest OpenAI-style chat completion a Hermes profile answers with: one assistant message.
public record ChatCompletionPojo(String object, List<Choice> choices) {

  private static final String CHAT_COMPLETION = "chat.completion";
  private static final String ASSISTANT = "assistant";
  private static final String SEO_DISCLAIMER = "Suggestions only; the seller decides.";

  public record Choice(int index, Message message) {
  }

  public record Message(String role, String content) {
  }

  public static ChatCompletionPojo answering(String content) {
    return new ChatCompletionPojo(CHAT_COMPLETION, List.of(new Choice(0, new Message(ASSISTANT, content))));
  }

  // The buyer-queries answer the listing response graph expects: {"queries": [...]}.
  public static ChatCompletionPojo queries(List<String> queries) {
    return answering(JsonConverter.toJson(new QueriesAnswer(queries)));
  }

  // The listing SEO answer HermesAI.analyzeListingSeo expects: {"recommendations": [...], "disclaimer": "..."}.
  public static ChatCompletionPojo seo(List<SeoRecommendation> recommendations) {
    return answering(JsonConverter.toJson(new SeoAnswer(recommendations, SEO_DISCLAIMER)));
  }

  public String toJson() {
    return JsonConverter.toJson(this);
  }

  private record QueriesAnswer(List<String> queries) {
  }

  public record SeoRecommendation(String field, String proposedValue, String rationale) {

    private static final String RATIONALE = "Buyers search for the item type and model first.";

    public static SeoRecommendation title(String value) {
      return new SeoRecommendation("title", value, RATIONALE);
    }

    public static SeoRecommendation description(String value) {
      return new SeoRecommendation("description", value, RATIONALE);
    }
  }

  private record SeoAnswer(List<SeoRecommendation> recommendations, String disclaimer) {
  }
}
