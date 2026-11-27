package main

import "github.com/gin-gonic/gin"

func Register(r *gin.Engine) {
	r.GET("/v4/orders/:id", getOrder)
	r.POST("/v4/orders", createOrder)
}
