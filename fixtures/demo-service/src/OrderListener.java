package com.example.orders;

import org.springframework.kafka.annotation.KafkaListener;

public class OrderListener {

    @KafkaListener(topics = "order.created", groupId = "order-notifier")
    public void onOrderCreated(OrderCreatedEvent event) {
        notifier.send(event.orderId());
    }
}
